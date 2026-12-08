/** #547 PR 1: Always allow rows, the never list and the pure matcher (docs/design/ALWAYS-ALLOW.md). */
import { chmodSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  HIGH_RISK_CJK,
  HIGH_RISK_TEXT_RE,
  HIGH_RISK_WORDS,
  NEVER_REMEMBER_CJK,
  NEVER_REMEMBER_WORDS,
  neverRememberWords,
  REMEMBERABLE_CJK,
  REMEMBERABLE_WORDS,
} from '../../src/safety/classify.js';
import { evaluate } from '../../src/safety/policy.js';
import {
  matchRemembered,
  MAX_REMEMBERED_ROWS,
  neverAllowReason,
  parsePermissions,
  readPermissions,
  rememberableKeys,
  type RememberedRow,
} from '../../src/safety/remembered.js';
import type { ActionRequest } from '../../src/types.js';
import { button, el, req, safetyCfg, state } from './fixtures.js';

const GEMINI = 'https://gemini.google.com/app';
const st = state({ safety: safetyCfg({ sensitiveDomains: ['mybank.example'] }) });
const lists = st.lists;

/** The Gemini case: Enter in an editable area that is not in a form. */
function geminiEnter(over: Partial<ActionRequest> = {}, elOver: Parameters<typeof el>[0] = {}): ActionRequest {
  return req({
    kind: 'press',
    tool: 'press_key',
    key: 'Enter',
    focus: 'element',
    pageUrl: GEMINI,
    element: el({ tag: 'div', role: 'textbox', inputType: null, isEditable: true, ariaLabel: 'Enter a prompt here', frameUrl: GEMINI, ...elOver }),
    ...over,
  });
}

const allow = (host: string, rule = 'high-risk-key'): RememberedRow => ({ host, rule, choice: 'allow', since: '2026-12-08' });
const block = (host: string, rule = 'high-risk-key'): RememberedRow => ({ host, rule, choice: 'block', since: '2026-12-08' });

function verdict(r: ActionRequest, rows: RememberedRow[]) {
  const s = state({ safety: st.safety, lists: st.lists, privateReads: st.privateReads });
  return matchRemembered(r, evaluate(r, s), rows, lists);
}

describe('word groups', () => {
  it('every high-risk word is in exactly one group', () => {
    const can = new Set(REMEMBERABLE_WORDS);
    const never = new Set(NEVER_REMEMBER_WORDS);
    expect([...can].filter((w) => never.has(w))).toEqual([]);
    expect(new Set(HIGH_RISK_WORDS)).toEqual(new Set([...can, ...never]));
    expect(REMEMBERABLE_CJK.filter((w) => NEVER_REMEMBER_CJK.includes(w))).toEqual([]);
    expect(new Set(HIGH_RISK_CJK)).toEqual(new Set([...REMEMBERABLE_CJK, ...NEVER_REMEMBER_CJK]));
  });

  it('the money words are high-risk and never rememberable', () => {
    for (const w of ['money', 'send money', 'wire', 'payment', 'virement', 'enviar dinero', 'bonifico', 'überweisung', 'денежный перевод']) {
      expect(HIGH_RISK_TEXT_RE.test(w), w).toBe(true);
      expect(NEVER_REMEMBER_WORDS).toContain(w);
    }
  });

  it('"Translate" in Russian is not a money word', () => {
    expect(HIGH_RISK_TEXT_RE.test('Перевести')).toBe(false);
  });

  it('"Send money" finds the never word that highRiskReason would miss behind "send"', () => {
    expect(neverRememberWords(button('Send money'))).toContain('send money');
    expect(neverRememberWords(button('Send'))).toEqual([]);
    expect(neverRememberWords(el({ name: 'Message', placeholder: 'Delete this' }))).toEqual(['delete']);
    expect(neverRememberWords(el({ ariaLabel: '送金する' }))).toEqual(['送金']);
  });
});

describe('neverAllowReason (host and rule only, for the app server)', () => {
  it('allows only high-risk-key on an ordinary exact host', () => {
    expect(neverAllowReason('gemini.google.com', 'high-risk-key', lists)).toBeNull();
    expect(neverAllowReason('gemini.google.com', 'high-risk-click', lists)).toBe('rule');
  });

  it.each([
    'first-interaction', 'first-destination', 'sensitive-domain', 'cross-site-typing', 'cross-site-navigate',
    'upload', 'paste', 'evaluate', 'dialog-accept', 'destructive-shortcut', 'secret-field', 'blocked-url', 'rate-limit',
  ])('never offers %s', (rule) => {
    expect(neverAllowReason('gemini.google.com', rule, lists)).toBe('rule');
  });

  it.each([
    ['mail.google.com', 'sensitive host'],
    ['outlook.live.com', 'sensitive host'],
    ['docs.google.com', 'private host'],
    ['notebooklm.google.com', 'private host'],
    ['www.paypal.com', 'sensitive host'],
    ['mybank.example', 'sensitive host'],
    ['app.mybank.example', 'sensitive host'],
    ['passwords.google.com', 'blocked host'],
  ])('never offers a row on %s', (host, why) => {
    expect(neverAllowReason(host, 'high-risk-key', lists)).toBe(why);
  });

  it('a private entry with a path makes the whole host a never host (rows are per host)', () => {
    for (const h of ['x.com', 'www.linkedin.com', 'linkedin.com', 'www.facebook.com']) {
      expect(neverAllowReason(h, 'high-risk-key', lists), h).toBe('private host');
    }
  });

  it('user lists count, path-scoped ones too', () => {
    const own = state({ safety: safetyCfg({ sensitiveDomains: ['portal.example/billing'], blockedDomains: ['vault.example'] }) }).lists;
    expect(neverAllowReason('portal.example', 'high-risk-key', own)).toBe('sensitive host');
    expect(neverAllowReason('vault.example', 'high-risk-key', own)).toBe('blocked host');
  });

  it('allows the AI chat hosts, exact host only', () => {
    for (const h of ['gemini.google.com', 'chatgpt.com', 'chat.openai.com', 'claude.ai']) {
      expect(neverAllowReason(h, 'high-risk-key', lists), h).toBeNull();
    }
    expect(neverAllowReason('evil.claude.ai', 'high-risk-key', lists)).toBe('private host');
  });

  it('refuses a host that is not exact and normalized', () => {
    for (const h of ['', '192.168.1.1', '10.0.0.5', '[::1]', 'localhost', 'Gemini.Google.com', 'gemini.google.com.', '*.google.com', 'gemini.google.com:443', 'a b']) {
      expect(neverAllowReason(h, 'high-risk-key', lists), h).toBe('host');
    }
  });
});

describe('rememberableKeys (what the Ask box may offer)', () => {
  const keys = (r: ActionRequest) => rememberableKeys(r, evaluate(r, st), lists);

  it('offers Enter in a message editor outside a form on the exact host', () => {
    expect(keys(geminiEnter())).toEqual([{ host: 'gemini.google.com', rule: 'high-risk-key' }]);
    expect(keys(geminiEnter({}, { tag: 'textarea', role: 'textbox' }))).toEqual([{ host: 'gemini.google.com', rule: 'high-risk-key' }]);
    expect(keys(geminiEnter({ key: 'Meta+Enter' }))).toEqual([{ host: 'gemini.google.com', rule: 'high-risk-key' }]);
  });

  it('offers type with submit (key Enter) into the editor', () => {
    const r = geminiEnter({ kind: 'type', tool: 'type', text: 'hello', focus: undefined });
    expect(keys(r)).toEqual([{ host: 'gemini.google.com', rule: 'high-risk-key' }]);
  });

  it('never offers Enter in a single-line field', () => {
    expect(keys(geminiEnter({}, { tag: 'input', inputType: 'text' }))).toBeNull();
  });

  it('never offers Enter in an editor inside a form (its submit button may say Delete)', () => {
    expect(keys(geminiEnter({}, { inForm: true, ariaLabel: 'Item name' }))).toBeNull();
  });

  it('never offers when a label holds a never word', () => {
    expect(keys(geminiEnter({}, { ariaLabel: 'Send money note' }))).toBeNull();
    expect(keys(geminiEnter({}, { placeholder: 'Write a comment to delete' }))).toBeNull();
  });

  it('never offers in a payment frame or a frame from another host', () => {
    expect(keys(geminiEnter({}, { frameUrl: 'https://js.stripe.com/v3/frame' }))).toBeNull();
    expect(keys(geminiEnter({}, { frameUrl: 'https://widget.example.net/chat' }))).toBeNull();
  });

  it('never offers Shift+Enter, Alt+Enter or Enter with unknown focus', () => {
    expect(keys(geminiEnter({ key: 'Alt+Enter' }))).toBeNull();
    expect(keys(geminiEnter({ focus: 'unknown' }))).toBeNull();
  });

  it('never offers on a DM composer of a site whose private entry has a path', () => {
    const r = geminiEnter({ pageUrl: 'https://x.com/compose/post' }, { frameUrl: 'https://x.com/compose/post' });
    expect(keys(r)).toBeNull();
  });

  it('never offers Meta+Enter with no known focused element', () => {
    expect(keys(geminiEnter({ key: 'Meta+Enter', focus: 'none', element: undefined }))).toBeNull();
  });

  it('never offers when another confirm rule also fired', () => {
    const r = geminiEnter({ pageUrl: 'https://mybank.example/chat' }, { frameUrl: 'https://mybank.example/chat' });
    const d = evaluate(r, st);
    expect(d.rules).toEqual(expect.arrayContaining(['sensitive-domain', 'high-risk-key']));
    expect(rememberableKeys(r, d, lists)).toBeNull();
  });

  it('never offers a click on a Send button yet (Enter only, Cris 2026-12-08)', () => {
    const r = req({ pageUrl: GEMINI, element: button('Send', { frameUrl: GEMINI }) });
    expect(evaluate(r, st).rules).toEqual(['high-risk-click']);
    expect(keys(r)).toBeNull();
  });

  it('never offers for a deny or an allow verdict', () => {
    const typed = req({ kind: 'type', tool: 'type', text: 'hi', pageUrl: GEMINI, element: el({ frameUrl: GEMINI }) });
    expect(evaluate(typed, st).verdict).toBe('allow');
    expect(keys(typed)).toBeNull();
    const secret = geminiEnter({ kind: 'type', tool: 'type', text: 'x' }, { inputType: 'password', tag: 'input' });
    expect(evaluate(secret, st).verdict).toBe('deny');
    expect(keys(secret)).toBeNull();
  });

  it('never offers on a private host, even for Enter in a message editor', () => {
    const r = geminiEnter({ pageUrl: 'https://mail.google.com/mail/u/0/' }, { frameUrl: 'https://mail.google.com/mail/u/0/' });
    expect(keys(r)).toBeNull();
  });
});

describe('matchRemembered', () => {
  it('asks with no rows', () => {
    expect(verdict(geminiEnter(), [])).toBe('ask');
  });

  it('allows the Gemini Enter with an Allow row for that exact host only', () => {
    expect(verdict(geminiEnter(), [allow('gemini.google.com')])).toBe('allow');
    expect(verdict(geminiEnter(), [allow('google.com')])).toBe('ask');
    expect(verdict(geminiEnter(), [allow('bard.google.com')])).toBe('ask');
    expect(verdict(geminiEnter(), [allow('gemini.google.com', 'high-risk-click')])).toBe('ask');
  });

  it('an Allow row does nothing for a step that cannot be remembered', () => {
    expect(verdict(geminiEnter({}, { inForm: true }), [allow('gemini.google.com')])).toBe('ask');
    expect(verdict(geminiEnter({}, { tag: 'input', inputType: 'text' }), [allow('gemini.google.com')])).toBe('ask');
  });

  it('an Allow row on a never host does nothing (a hand-edited file)', () => {
    const r = geminiEnter({ pageUrl: 'https://mail.google.com/mail/u/0/' }, { frameUrl: 'https://mail.google.com/mail/u/0/' });
    expect(verdict(r, [allow('mail.google.com')])).toBe('ask');
  });

  it('an Allow row does nothing for an editor labelled Send money', () => {
    expect(verdict(geminiEnter({}, { ariaLabel: 'Send money' }), [allow('gemini.google.com')])).toBe('ask');
  });

  it('an Allow row does nothing for a plain form submit click', () => {
    const r = req({ pageUrl: GEMINI, element: button('Go', { frameUrl: GEMINI, isSubmit: true, inForm: true, text: 'Go' }) });
    expect(evaluate(r, st).rules).toEqual(['high-risk-click']);
    expect(verdict(r, [allow('gemini.google.com', 'high-risk-click')])).toBe('ask');
  });

  it('an Allow row on x.com does nothing for its message composer', () => {
    const r = geminiEnter({ pageUrl: 'https://x.com/messages/1' }, { frameUrl: 'https://x.com/messages/1' });
    expect(verdict(r, [allow('x.com')])).toBe('ask');
  });

  it('a Block row refuses without asking, for any rule', () => {
    expect(verdict(geminiEnter(), [block('gemini.google.com')])).toBe('block');
    const click = req({ pageUrl: GEMINI, element: button('Send', { frameUrl: GEMINI }) });
    expect(verdict(click, [block('gemini.google.com', 'high-risk-click')])).toBe('block');
    expect(verdict(geminiEnter({}, { inForm: true }), [block('gemini.google.com')])).toBe('block');
  });

  it('Block wins over Allow when two fired rules disagree', () => {
    const r = geminiEnter({ pageUrl: 'https://mybank.example/chat' }, { frameUrl: 'https://mybank.example/chat' });
    expect(verdict(r, [allow('mybank.example'), block('mybank.example', 'sensitive-domain')])).toBe('block');
  });

  it('a row never changes a deny', () => {
    const r = geminiEnter({ kind: 'type', tool: 'type', text: 'x' }, { inputType: 'password', tag: 'input' });
    expect(verdict(r, [allow('gemini.google.com'), block('gemini.google.com', 'secret-field')])).toBe('ask');
  });
});

describe('permissions.json reader', () => {
  const ok = { version: 1, rows: [allow('gemini.google.com'), block('example.com', 'high-risk-click')] };

  it('reads a valid file', () => {
    expect(parsePermissions(ok)).toEqual(ok.rows);
  });

  it.each([
    ['not an object', []],
    ['wrong version', { version: 2, rows: [] }],
    ['extra key', { ...ok, extra: 1 }],
    ['rows not a list', { version: 1, rows: {} }],
    ['extra row key', { version: 1, rows: [{ ...allow('a.com'), note: 'x' }] }],
    ['missing since', { version: 1, rows: [{ host: 'a.com', rule: 'high-risk-key', choice: 'allow' }] }],
    ['unknown choice', { version: 1, rows: [{ ...allow('a.com'), choice: 'ask' }] }],
    ['host not normalized', { version: 1, rows: [allow('A.com')] }],
    ['host with scheme', { version: 1, rows: [allow('https://a.com')] }],
    ['bad rule id', { version: 1, rows: [allow('a.com', 'High Risk')] }],
    ['bad date', { version: 1, rows: [{ ...allow('a.com'), since: 'yesterday' }] }],
    ['duplicate key', { version: 1, rows: [allow('a.com'), block('a.com')] }],
    ['too many rows', { version: 1, rows: Array.from({ length: MAX_REMEMBERED_ROWS + 1 }, (_, i) => allow(`h${i}.com`)) }],
  ])('rejects the whole file: %s', (_what, state) => {
    expect(parsePermissions(state)).toBeNull();
  });

  const dir = mkdtempSync(join(tmpdir(), 'stephen-perm-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('reads a private file and treats anything unsafe or broken as empty', () => {
    const good = join(dir, 'good.json');
    writeFileSync(good, JSON.stringify(ok), { mode: 0o600 });
    chmodSync(good, 0o600);
    expect(readPermissions(good)).toEqual(ok.rows);

    expect(readPermissions(join(dir, 'missing.json'))).toEqual([]);

    const open = join(dir, 'open.json');
    writeFileSync(open, JSON.stringify(ok));
    chmodSync(open, 0o644);
    expect(readPermissions(open)).toEqual([]);

    const link = join(dir, 'link.json');
    symlinkSync(good, link);
    expect(readPermissions(link)).toEqual([]);

    const broken = join(dir, 'broken.json');
    writeFileSync(broken, '{"version":1,"rows":[', { mode: 0o600 });
    chmodSync(broken, 0o600);
    expect(readPermissions(broken)).toEqual([]);
  });
});
