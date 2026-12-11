import { chmodSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  HIGH_RISK_CAN_REMEMBER,
  HIGH_RISK_CJK,
  HIGH_RISK_CJK_CAN_REMEMBER,
  HIGH_RISK_CJK_NEVER,
  HIGH_RISK_NEVER,
  HIGH_RISK_WORDS,
  highRiskReason,
} from '../../src/safety/classify.js';
import { privateDataHost } from '../../src/safety/egress.js';
import { compileLists, evaluate, type PrivateRead } from '../../src/safety/policy.js';
import {
  AI_CHAT_HOSTS,
  canRemember,
  hasNeverWord,
  MAX_PERMISSION_ROWS,
  MAX_PERMISSIONS_BYTES,
  readPermissions,
  rememberedVerdict,
  rowHost,
  type RememberedRow,
} from '../../src/safety/remembered.js';
import type { ActionRequest, PolicyDecision } from '../../src/types.js';
import { button, el, req, safetyCfg, state } from './fixtures.js';

const HOST = 'chat.example.com';
const PAGE = `https://${HOST}/c/1`;
const lists = compileLists(safetyCfg());

/** Enter in a chat box that is not in a form: the one step Always allow is for. */
function enterInEditor(over: Partial<ActionRequest> = {}, elOver: Parameters<typeof el>[0] = {}): ActionRequest {
  return req({
    kind: 'press',
    tool: 'press_key',
    key: 'Enter',
    focus: 'element',
    pageUrl: PAGE,
    element: el({ tag: 'div', role: 'textbox', inputType: null, isEditable: true, ariaLabel: 'Message', frameUrl: PAGE, ...elOver }),
    ...over,
  });
}

const row = (rule: string, choice: 'allow' | 'block', host = HOST): RememberedRow => ({ host, rule, choice, since: '2026-12-07' });
const decide = (r: ActionRequest): PolicyDecision => evaluate(r, state());

describe('HIGH_RISK_WORDS split', () => {
  it('puts every word in exactly one group', () => {
    const can = new Set(HIGH_RISK_CAN_REMEMBER);
    const never = new Set(HIGH_RISK_NEVER);
    expect([...can].filter((w) => never.has(w))).toEqual([]);
    expect(new Set(HIGH_RISK_WORDS)).toEqual(new Set([...can, ...never]));
    expect(HIGH_RISK_CJK_CAN_REMEMBER.filter((w) => HIGH_RISK_CJK_NEVER.includes(w))).toEqual([]);
    expect(new Set(HIGH_RISK_CJK)).toEqual(new Set([...HIGH_RISK_CJK_CAN_REMEMBER, ...HIGH_RISK_CJK_NEVER]));
  });

  it('pins the can-remember group to sending and posting words', () => {
    expect([...HIGH_RISK_CAN_REMEMBER].sort()).toEqual(
      [
        'send', 'send now', 'resend', 'submit', 'post', 'repost', 'retweet', 'tweet', 'publish', 'comment', 'reply all',
        'forward', 'envoyer', 'publier', 'répondre à tous', 'enviar', 'publicar', 'responder a todos', 'reenviar',
        'encaminhar', 'invia', 'inviare', 'pubblica', 'inoltra', 'senden', 'absenden', 'versenden', 'veröffentlichen',
        'posten', 'weiterleiten', 'verzenden', 'versturen', 'publiceren', 'doorsturen', 'отправить', 'опубликовать',
        'переслать',
      ].sort(),
    );
  });

  it('still makes every word high risk, as before the split', () => {
    for (const w of HIGH_RISK_WORDS) expect(highRiskReason(button(w)), w).toBe(w);
    for (const w of HIGH_RISK_CJK) expect(highRiskReason(button(w)), w).toBe(w);
  });

  it('never group words are never words; can-remember words are not', () => {
    for (const w of HIGH_RISK_NEVER) expect(hasNeverWord(button(w)), w).toBe(true);
    for (const w of HIGH_RISK_CJK_NEVER) expect(hasNeverWord(button(w)), w).toBe(true);
    for (const w of HIGH_RISK_CAN_REMEMBER) expect(hasNeverWord(button(w)), w).toBe(false);
    for (const w of HIGH_RISK_CJK_CAN_REMEMBER) expect(hasNeverWord(button(w)), w).toBe(false);
  });

  it('finds a never word anywhere in a label, not only the first match', () => {
    expect(highRiskReason(button('Send money'))).toBe('send');
    expect(hasNeverWord(button('Send money'))).toBe(true);
    expect(hasNeverWord(button('Send', { ariaLabel: 'Send payment' }))).toBe(true);
    expect(hasNeverWord(button('Envoyer', { text: 'Envoyer et supprimer' }))).toBe(true);
    expect(hasNeverWord(button('Senden', { name: 'Geld senden' }))).toBe(true);
    expect(hasNeverWord(el({ placeholder: 'Password' }))).toBe(true);
    expect(hasNeverWord(button('送信して削除'))).toBe(true);
    expect(hasNeverWord(button('Send now'))).toBe(false);
  });

  it('reads the name and id attributes as words', () => {
    expect(hasNeverWord(el({ nameAttr: 'paymentNote' }))).toBe(true);
    expect(hasNeverWord(el({ idAttr: 'wire-memo' }))).toBe(true);
    expect(hasNeverWord(el({ idAttr: 'delete_reason' }))).toBe(true);
    expect(hasNeverWord(el({ nameAttr: 'userPassword' }))).toBe(true);
    expect(hasNeverWord(el({ idAttr: 'prompt-textarea', nameAttr: 'message' }))).toBe(false);
    expect(hasNeverWord(el({ idAttr: 'chatSendBox' }))).toBe(false);
  });
});

describe('rowHost', () => {
  it('is the exact normalized page host', () => {
    expect(rowHost(enterInEditor({ pageUrl: 'https://Chat.Example.COM./x' }, { frameUrl: 'https://chat.example.com/y' }))).toBe(HOST);
  });
  it('is null for an element in a frame from another host', () => {
    expect(rowHost(enterInEditor({}, { frameUrl: 'https://widget.other.com/f' }))).toBeNull();
    expect(rowHost(enterInEditor({}, { frameUrl: 'https://sub.chat.example.com/f' }))).toBeNull();
  });
  it('is null for http or a non-default port, on the page or the frame', () => {
    expect(rowHost(enterInEditor({ pageUrl: `http://${HOST}/c/1` }, { frameUrl: `http://${HOST}/c/1` }))).toBeNull();
    expect(rowHost(enterInEditor({ pageUrl: `https://${HOST}:8443/c/1` }, { frameUrl: `https://${HOST}:8443/c/1` }))).toBeNull();
    expect(rowHost(enterInEditor({}, { frameUrl: `http://${HOST}/f` }))).toBeNull();
    expect(rowHost(enterInEditor({}, { frameUrl: `https://${HOST}:444/f` }))).toBeNull();
    expect(rowHost(enterInEditor({ pageUrl: `https://${HOST}:443/c/1` }))).toBe(HOST);
  });
  it('is null for a non-web page or frame', () => {
    expect(rowHost(enterInEditor({ pageUrl: 'about:blank' }))).toBeNull();
    expect(rowHost(enterInEditor({}, { frameUrl: 'about:srcdoc' }))).toBeNull();
  });
});

describe('canRemember (the never check)', () => {
  it('allows Enter and Cmd+Enter in a message editor outside a form', () => {
    expect(canRemember(enterInEditor(), 'high-risk-key', lists, [])).toBe(true);
    expect(canRemember(enterInEditor({ key: 'Meta+Enter' }), 'high-risk-key', lists, [])).toBe(true);
    expect(canRemember(enterInEditor({ key: 'Control+Enter' }), 'high-risk-key', lists, [])).toBe(true);
    expect(canRemember(enterInEditor({}, { tag: 'textarea', role: 'textbox' }), 'high-risk-key', lists, [])).toBe(true);
    expect(canRemember(enterInEditor({ kind: 'type', tool: 'type', text: 'hi', focus: undefined }), 'high-risk-key', lists, [])).toBe(true);
  });

  it('refuses Enter with Shift or Alt, and keys that are not Enter', () => {
    expect(canRemember(enterInEditor({ key: 'Shift+Enter' }), 'high-risk-key', lists, [])).toBe(false);
    expect(canRemember(enterInEditor({ key: 'Alt+Enter' }), 'high-risk-key', lists, [])).toBe(false);
    expect(canRemember(enterInEditor({ key: 'Tab' }), 'high-risk-key', lists, [])).toBe(false);
    expect(canRemember(enterInEditor({ key: undefined }), 'high-risk-key', lists, [])).toBe(false);
  });

  it('refuses Enter in a single-line field', () => {
    expect(canRemember(enterInEditor({}, { tag: 'input', inputType: 'text' }), 'high-risk-key', lists, [])).toBe(false);
  });

  it('refuses Enter in a field inside a form whose submit button says "Delete"', () => {
    const r = enterInEditor({}, { tag: 'textarea', labelText: 'Item name', inForm: true, formAction: `${PAGE}/delete` });
    expect(decide(r).rules).toContain('high-risk-key');
    expect(canRemember(r, 'high-risk-key', lists, [])).toBe(false);
    expect(rememberedVerdict(r, decide(r), [row('high-risk-key', 'allow')], lists, [])).toBe('ask');
  });

  it('refuses when focus is not the element', () => {
    expect(canRemember(enterInEditor({ focus: 'none' }), 'high-risk-key', lists, [])).toBe(false);
    expect(canRemember(enterInEditor({ focus: 'unknown' }), 'high-risk-key', lists, [])).toBe(false);
    expect(canRemember(enterInEditor({ element: undefined }), 'high-risk-key', lists, [])).toBe(false);
  });

  it('refuses a label with a never word, a secret-looking field and a submit control', () => {
    expect(canRemember(enterInEditor({}, { ariaLabel: 'Send money' }), 'high-risk-key', lists, [])).toBe(false);
    expect(canRemember(enterInEditor({}, { placeholder: 'Payment note' }), 'high-risk-key', lists, [])).toBe(false);
    expect(canRemember(enterInEditor({}, { ariaLabel: 'Password' }), 'high-risk-key', lists, [])).toBe(false);
    expect(canRemember(enterInEditor({}, { isSubmit: true }), 'high-risk-key', lists, [])).toBe(false);
  });

  it('refuses a cross-host frame and a payment frame', () => {
    expect(canRemember(enterInEditor({}, { frameUrl: 'https://widget.other.com/f' }), 'high-risk-key', lists, [])).toBe(false);
    expect(canRemember(enterInEditor({ pageUrl: 'https://js.stripe.com/v3' }, { frameUrl: 'https://js.stripe.com/v3' }), 'high-risk-key', lists, [])).toBe(false);
  });

  it.each([
    ['mail', 'https://mail.google.com/mail/u/0/'],
    ['private app', 'https://docs.google.com/document/d/1'],
    ['AI chat host not on the list', 'https://notebooklm.google.com/'],
    ['sensitive site', 'https://www.chase.com/'],
    ['sensitive site by TLD', 'https://my.bank/'],
  ])('refuses a never host: %s', (_kind, url) => {
    expect(canRemember(enterInEditor({ pageUrl: url }, { frameUrl: url }), 'high-risk-key', lists, [])).toBe(false);
  });

  it("refuses a host on the user's sensitiveDomains", () => {
    const mine = compileLists(safetyCfg({ sensitiveDomains: [HOST] }));
    expect(canRemember(enterInEditor(), 'high-risk-key', mine, [])).toBe(false);
  });

  it.each([
    'high-risk-click', 'first-interaction', 'first-destination', 'sensitive-domain', 'cross-site-typing',
    'cross-site-navigate', 'upload', 'paste', 'evaluate', 'dialog-accept', 'destructive-shortcut', 'secret-field',
    'blocked-url', 'rate-limit', 'made-up-rule',
  ])('never remembers %s', (rule) => {
    expect(canRemember(enterInEditor(), rule, lists, [])).toBe(false);
  });
});

describe('a local page (#713)', () => {
  it.each(['https://nas.local/chat', 'https://192.168.1.20/chat'])('no saved Allow applies on %s, said by the owner or not', (page) => {
    const r = enterInEditor({ pageUrl: page }, { frameUrl: page });
    const host = new URL(page).host;
    const rows = [row('high-risk-key', 'allow', host), row('local-address', 'allow', host)];
    expect(canRemember(r, 'high-risk-key', lists, [])).toBe(false);
    expect(canRemember(r, 'local-address', lists, [])).toBe(false);
    for (const said of [[], [host]]) {
      const d = evaluate(r, state({ ownerAddresses: said }));
      expect(d.verdict).toBe('confirm');
      expect(rememberedVerdict(r, d, rows, lists, [])).toBe('ask');
    }
  });
});

describe('rememberedVerdict', () => {
  it('allows the Enter step when the host has an allow row', () => {
    const r = enterInEditor();
    expect(decide(r)).toMatchObject({ verdict: 'confirm', rules: ['high-risk-key'] });
    expect(rememberedVerdict(r, decide(r), [row('high-risk-key', 'allow')], lists, [])).toBe('allow');
  });

  it('asks with no rows, or rows for another host or a parent domain', () => {
    const r = enterInEditor();
    expect(rememberedVerdict(r, decide(r), [], lists, [])).toBe('ask');
    expect(rememberedVerdict(r, decide(r), [row('high-risk-key', 'allow', 'other.com')], lists, [])).toBe('ask');
    expect(rememberedVerdict(r, decide(r), [row('high-risk-key', 'allow', 'example.com')], lists, [])).toBe('ask');
  });

  it('blocks when any fired rule has a block row, even next to an allow row', () => {
    const r = enterInEditor();
    expect(rememberedVerdict(r, decide(r), [row('high-risk-key', 'block')], lists, [])).toBe('block');
    expect(rememberedVerdict(r, decide(r), [row('high-risk-key', 'allow'), row('high-risk-key', 'block')], lists, [])).toBe('block');
  });

  it('blocks on a never host and for a never rule: block is safe for any rule', () => {
    const mail = 'https://mail.google.com/mail/u/0/';
    const r = enterInEditor({ pageUrl: mail }, { frameUrl: mail });
    expect(rememberedVerdict(r, decide(r), [row('high-risk-key', 'block', 'mail.google.com')], lists, [])).toBe('block');
    const up = req({ kind: 'upload', tool: 'upload_file', pageUrl: PAGE, element: el({ inputType: 'file', frameUrl: PAGE }), files: ['/x'] });
    expect(decide(up).verdict).toBe('confirm');
    expect(rememberedVerdict(up, decide(up), [row('upload', 'block')], lists, [])).toBe('block');
  });

  it('ignores an allow row on a never host or for a never rule (a hand-edited file)', () => {
    const mail = 'https://mail.google.com/mail/u/0/';
    const r = enterInEditor({ pageUrl: mail }, { frameUrl: mail });
    expect(rememberedVerdict(r, decide(r), [row('high-risk-key', 'allow', 'mail.google.com')], lists, [])).toBe('ask');
    const up = req({ kind: 'upload', tool: 'upload_file', pageUrl: PAGE, element: el({ inputType: 'file', frameUrl: PAGE }), files: ['/x'] });
    expect(rememberedVerdict(up, decide(up), [row('upload', 'allow')], lists, [])).toBe('ask');
  });

  it('asks when one of several fired rules has no allow row', () => {
    const r = enterInEditor();
    const two: PolicyDecision = { verdict: 'confirm', risk: 'high', rules: ['high-risk-key', 'first-interaction'], reason: '' };
    expect(rememberedVerdict(r, two, [row('high-risk-key', 'allow'), row('first-interaction', 'allow')], lists, [])).toBe('ask');
  });

  it('asks for a click on a Send button: clicks are not remembered yet', () => {
    const c = req({ kind: 'click', pageUrl: PAGE, element: button('Send', { frameUrl: PAGE }) });
    expect(decide(c).rules).toEqual(['high-risk-click']);
    expect(rememberedVerdict(c, decide(c), [row('high-risk-click', 'allow')], lists, [])).toBe('ask');
  });

  it('asks for a click on "Send money" and on a plain form submit', () => {
    const money = req({ kind: 'click', pageUrl: PAGE, element: button('Send money', { frameUrl: PAGE }) });
    expect(rememberedVerdict(money, decide(money), [row('high-risk-click', 'allow')], lists, [])).toBe('ask');
    const submit = req({ kind: 'click', pageUrl: PAGE, element: button('Go', { isSubmit: true, inForm: true, frameUrl: PAGE }) });
    expect(highRiskReason(submit.element!)).toBe('form submit');
    expect(rememberedVerdict(submit, decide(submit), [row('high-risk-click', 'allow')], lists, [])).toBe('ask');
  });

  it('asks for Enter in a cross-host frame even with a row for either host', () => {
    const r = enterInEditor({}, { frameUrl: 'https://widget.other.com/f' });
    expect(rememberedVerdict(r, decide(r), [row('high-risk-key', 'allow'), row('high-risk-key', 'allow', 'widget.other.com')], lists, [])).toBe('ask');
  });

  it('never changes a deny or an allow verdict', () => {
    const r = enterInEditor();
    const deny: PolicyDecision = { verdict: 'deny', risk: 'high', rules: ['high-risk-key'], reason: '' };
    const allow: PolicyDecision = { verdict: 'allow', risk: 'low', rules: [], reason: '' };
    expect(rememberedVerdict(r, deny, [row('high-risk-key', 'block')], lists, [])).toBe('ask');
    expect(rememberedVerdict(r, allow, [row('high-risk-key', 'block')], lists, [])).toBe('ask');
  });
});

describe('readPermissions (strict reader)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'stephen-perm-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  let n = 0;
  const file = (body: string, mode = 0o600): string => {
    const p = join(dir, `p${n++}.json`);
    writeFileSync(p, body);
    chmodSync(p, mode);
    return p;
  };
  const good = [row('high-risk-key', 'allow'), row('upload', 'block', 'files.example.com')];

  it('reads a valid file', () => {
    expect(readPermissions(file(JSON.stringify(good)))).toEqual(good);
    expect(readPermissions(file('[]'))).toEqual([]);
  });

  it.each([
    ['a missing file', () => join(dir, 'nope.json')],
    ['bad JSON', () => file('[{"host":')],
    ['not a list', () => file(JSON.stringify({ rows: good }))],
    ['an unknown key', () => file(JSON.stringify([{ ...good[0], note: 'x' }]))],
    ['a __proto__ key', () => file('[{"host":"chat.example.com","rule":"high-risk-key","choice":"allow","since":"2026-12-07","__proto__":{}}]')],
    ['a missing key', () => file(JSON.stringify([{ host: HOST, rule: 'high-risk-key', choice: 'allow' }]))],
    ['a wrong type', () => file(JSON.stringify([{ ...good[0], since: 20261207 }]))],
    ['an unknown choice', () => file(JSON.stringify([{ ...good[0], choice: 'ask' }]))],
    ['a wildcard host', () => file(JSON.stringify([{ ...good[0], host: '*.example.com' }]))],
    ['an uppercase host', () => file(JSON.stringify([{ ...good[0], host: 'Chat.Example.com' }]))],
    ['a host with a path', () => file(JSON.stringify([{ ...good[0], host: 'example.com/x' }]))],
    ['a bad date', () => file(JSON.stringify([{ ...good[0], since: 'yesterday' }]))],
    ['one bad row among good ones', () => file(JSON.stringify([...good, { ...good[0], rule: 'BAD RULE' }]))],
    ['too many rows', () => file(JSON.stringify(Array.from({ length: MAX_PERMISSION_ROWS + 1 }, () => good[0])))],
    ['a too large file', () => file(`[${' '.repeat(MAX_PERMISSIONS_BYTES)}]`)],
    ['a file others can read', () => file(JSON.stringify(good), 0o644)],
    ['a symlink', () => {
      const p = join(dir, `link${n++}.json`);
      symlinkSync(file(JSON.stringify(good)), p);
      return p;
    }],
  ])('reads %s as no rows, so Stephen asks', (_what, make) => {
    const rows = readPermissions(make());
    expect(rows).toEqual([]);
    const r = enterInEditor();
    expect(rememberedVerdict(r, decide(r), rows, lists, [])).toBe('ask');
  });

  it('keeps the full 200 rows', () => {
    const rows = Array.from({ length: MAX_PERMISSION_ROWS }, (_, i) => row('high-risk-key', 'allow', `h${i}.example.com`));
    expect(readPermissions(file(JSON.stringify(rows)))).toHaveLength(MAX_PERMISSION_ROWS);
  });
});

describe('AI chat hosts (owner decision 2026-12-09)', () => {
  const at = (host: string) => `https://${host}/app/1`;
  const onHost = (host: string, over: Partial<ActionRequest> = {}, elOver: Parameters<typeof el>[0] = {}) =>
    enterInEditor({ pageUrl: at(host), ...over }, { frameUrl: at(host), ...elOver });
  const read = (host: string, scope = host): PrivateRead => ({ host, scope, at: 1 });

  it('is exactly the named list', () => {
    expect([...AI_CHAT_HOSTS].sort()).toEqual(['chat.openai.com', 'chatgpt.com', 'claude.ai', 'gemini.google.com']);
  });

  describe.each([...AI_CHAT_HOSTS])('%s', (host) => {
    const allowRow = [row('high-risk-key', 'allow', host)];

    it('is a private source, so only the list makes it rememberable', () => {
      const r = onHost(host);
      expect(decide(r)).toMatchObject({ verdict: 'confirm', rules: ['high-risk-key'] });
      expect(canRemember(r, 'high-risk-key', lists, [])).toBe(true);
      expect(rememberedVerdict(r, decide(r), allowRow, lists, [])).toBe('allow');
    });

    it('remembers nothing but Enter into a message editor not in a form', () => {
      const click = req({ kind: 'click', pageUrl: at(host), element: button('Send', { frameUrl: at(host) }) });
      expect(rememberedVerdict(click, decide(click), [row('high-risk-click', 'allow', host)], lists, [])).toBe('ask');
      for (const rule of ['high-risk-click', 'upload', 'paste', 'sensitive-domain', 'first-interaction']) {
        expect(canRemember(onHost(host), rule, lists, []), rule).toBe(false);
      }
      expect(canRemember(onHost(host, {}, { tag: 'textarea', inForm: true, formAction: `${at(host)}/x` }), 'high-risk-key', lists, [])).toBe(false);
      expect(canRemember(onHost(host, {}, { tag: 'input', inputType: 'text' }), 'high-risk-key', lists, [])).toBe(false);
      expect(canRemember(onHost(host, {}, { ariaLabel: 'Send money' }), 'high-risk-key', lists, [])).toBe(false);
      expect(canRemember(onHost(host, {}, { frameUrl: 'https://js.stripe.com/v3' }), 'high-risk-key', lists, [])).toBe(false);
    });

    it("asks when the user's sensitiveDomains names the host, a parent domain or a path on it", () => {
      const parent = host.split('.').slice(-2).join('.');
      for (const entry of [host, parent, `${host}/settings`]) {
        const mine = compileLists(safetyCfg({ sensitiveDomains: [entry] }));
        expect(canRemember(onHost(host), 'high-risk-key', mine, []), entry).toBe(false);
      }
    });

    it('keeps the allow after reads of the same host only, in any chat', () => {
      const reads = [read(host, `${host}/a`), read(host, `${host}/b`)];
      expect(rememberedVerdict(onHost(host), decide(onHost(host)), allowRow, lists, reads)).toBe('allow');
    });

    it('asks after a private read of another host or a Stephen tool', () => {
      for (const other of ['mail.google.com', 'docs.google.com', privateDataHost('gmail')]) {
        const reads = [read(host), read(other)];
        expect(rememberedVerdict(onHost(host), decide(onHost(host)), allowRow, lists, reads), other).toBe('ask');
      }
    });

    it('refuses a subdomain, http and a port', () => {
      for (const url of [`https://x.${host}/a`, `http://${host}/a`, `https://${host}:8443/a`]) {
        const r = enterInEditor({ pageUrl: url }, { frameUrl: url });
        expect(canRemember(r, 'high-risk-key', lists, []), url).toBe(false);
        expect(rememberedVerdict(r, decide(r), allowRow, lists, []), url).toBe('ask');
      }
    });

    it('does not apply its row to a look-alike host', () => {
      const url = `https://${host}.evil.example/a`;
      const r = enterInEditor({ pageUrl: url }, { frameUrl: url });
      expect(rowHost(r)).toBe(`${host}.evil.example`);
      expect(rememberedVerdict(r, decide(r), allowRow, lists, [])).toBe('ask');
    });
  });

  it('other private reads do not matter on a host that is not private', () => {
    const r = enterInEditor();
    expect(rememberedVerdict(r, decide(r), [row('high-risk-key', 'allow')], lists, [read('mail.google.com')])).toBe('allow');
  });

  it('every other private host stays never', () => {
    const url = 'https://notebooklm.google.com/x';
    const r = enterInEditor({ pageUrl: url }, { frameUrl: url });
    expect(rememberedVerdict(r, decide(r), [row('high-risk-key', 'allow', 'notebooklm.google.com')], lists, [])).toBe('ask');
  });
});
