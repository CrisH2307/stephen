/**
 * Always allow (#547) PR 3, [DEV REVIEW]: the gate reads `<home>/permissions.json` for a `confirm` decision. A saved
 * Allow skips the question only at full trust; a saved Block refuses like a Deny click everywhere; anything else asks,
 * and the question says what may be remembered. docs/design/ALWAYS-ALLOW.md, "How the gate uses it".
 */
import { chmodSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { APP_REMEMBERABLE_MAX } from '../../src/app/protocol.js';
import { readPrivateJsonFile } from '../../src/lib/fs.js';
import { SafetyGate } from '../../src/safety/gate.js';
import { createSafety } from '../../src/safety/index.js';
import type { SafetySettings } from '../../src/safety/policy.js';
import { AI_CHAT_HOSTS, MAX_PERMISSION_ROWS, PERMISSIONS_FILE, REMEMBERABLE_RULES, writePermissions, type RememberedRow } from '../../src/safety/remembered.js';
import type { ActionRequest, AuditEntry, ConfirmOutcome, IAuditLog } from '../../src/types.js';
import { button, el, FakeConfirmer, req, resolvedConfig, safetyCfg } from './fixtures.js';

// Counts reads of the saved list; the real reader still runs.
vi.mock('../../src/lib/fs.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../src/lib/fs.js')>();
  return { ...real, readPrivateJsonFile: vi.fn(real.readPrivateJsonFile) };
});
const reads = vi.mocked(readPrivateJsonFile);

const HOST = 'chat.example.com';
const PAGE = `https://${HOST}/c/1`;
const MAIL = 'https://mail.google.com/mail/u/0/';
const dir = mkdtempSync(join(tmpdir(), 'stephen-gate-perm-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
beforeEach(() => reads.mockClear());
let n = 0;

class MemAudit implements IAuditLog {
  entries: AuditEntry[] = [];
  async append(e: Omit<AuditEntry, 'ts'> & { ts?: string }): Promise<void> {
    this.entries.push({ ...e, ts: e.ts ?? 'now' });
  }
  async recent(limit: number): Promise<AuditEntry[]> {
    return this.entries.slice(-limit).reverse();
  }
}

/** Enter in a chat box that is not in a form: the one step Always allow is for. */
function enterInEditor(over: Partial<ActionRequest> = {}, elOver: Parameters<typeof el>[0] = {}): ActionRequest {
  const pageUrl = over.pageUrl ?? PAGE;
  return req({
    kind: 'press',
    tool: 'press_key',
    key: 'Enter',
    focus: 'element',
    pageUrl,
    element: el({ tag: 'div', role: 'textbox', inputType: null, isEditable: true, ariaLabel: 'Message', frameUrl: pageUrl, ...elOver }),
    ...over,
  });
}

const row = (choice: 'allow' | 'block', host = HOST, rule = 'high-risk-key'): RememberedRow => ({ host, rule, choice, since: '2026-12-11' });
const OFFER = [{ host: HOST, rule: 'high-risk-key' }];

interface SetupOptions {
  rows?: RememberedRow[];
  answer?: ConfirmOutcome | (() => Promise<ConfirmOutcome>);
  kind?: string;
  trust?: 'wake';
  safety?: SafetySettings;
  /** false: the gate is built with no list path at all. */
  path?: false;
  /** Local addresses the owner said in the running command (#713). */
  said?: string[];
  /** Stephen's own test pages (#713). */
  selfPages?: string[];
}

function setup(o: SetupOptions = {}) {
  const path = join(dir, `permissions-${++n}.json`);
  if (o.rows) expect(writePermissions(path, o.rows)).toBe('saved');
  const audit = new MemAudit();
  const confirmer = new FakeConfirmer(o.answer ?? 'approved', o.kind ?? 'fake');
  const gate = new SafetyGate({
    safety: o.safety ?? safetyCfg(),
    confirmer,
    audit,
    now: () => 1_000_000,
    ...(o.path === false ? {} : { permissionsPath: path }),
    ...(o.trust ? { trust: o.trust } : {}),
    ...(o.said ? { ownerAddresses: () => o.said } : {}),
    ...(o.selfPages ? { selfPages: o.selfPages } : {}),
  });
  return { gate, audit, confirmer, path };
}

/** The audit line without the one mark a saved choice adds. */
function withoutMark(e: AuditEntry): AuditEntry {
  const { remembered: _remembered, ...args } = (e.args ?? {}) as Record<string, unknown>;
  return { ...e, args };
}

describe('a saved Allow (#547)', () => {
  it('skips the question for Enter in a message editor and marks the audit line', async () => {
    const asked = setup();
    const clicked = await asked.gate.check(enterInEditor());
    expect(clicked.decision).toMatchObject({ verdict: 'confirm', rules: ['high-risk-key'] });
    expect(asked.confirmer.prompts).toHaveLength(1);

    const saved = setup({ rows: [row('allow')] });
    const r = await saved.gate.check(enterInEditor());
    expect(saved.confirmer.prompts).toHaveLength(0);
    // The same result as an Allow click.
    expect(r).toEqual(clicked);
    expect(r).toMatchObject({ allowed: true, confirmation: 'approved', message: '' });
    expect(saved.audit.entries).toHaveLength(1);
    expect(saved.audit.entries[0]).toMatchObject({ verdict: 'confirm', confirmation: 'approved', outcome: 'ok', args: { rules: ['high-risk-key'], remembered: true } });
    expect(withoutMark(saved.audit.entries[0]!)).toEqual(asked.audit.entries[0]);
    expect(asked.audit.entries[0]!.args).not.toHaveProperty('remembered');
  });

  it('also covers Cmd+Enter and Enter sent by the type tool', async () => {
    for (const over of [{ key: 'Meta+Enter' }, { kind: 'type', tool: 'type', text: 'hi', focus: undefined }] as Partial<ActionRequest>[]) {
      const t = setup({ rows: [row('allow')] });
      const r = await t.gate.check(enterInEditor(over));
      expect(r.decision.rules, JSON.stringify(over)).toEqual(['high-risk-key']);
      expect(r.confirmation).toBe('approved');
      expect(t.confirmer.prompts).toHaveLength(0);
    }
  });

  it('is not used for a wake word or phone command (--trust wake): it asks, and offers nothing to remember', async () => {
    const t = setup({ rows: [row('allow')], trust: 'wake' });
    const r = await t.gate.check(enterInEditor());
    expect(t.confirmer.prompts).toHaveLength(1);
    expect(t.confirmer.prompts[0]).not.toHaveProperty('rememberable');
    expect(r.confirmation).toBe('approved');
    expect(t.audit.entries[0]!.args).not.toHaveProperty('remembered');
    // With no row it offers nothing either.
    const none = setup({ trust: 'wake' });
    await none.gate.check(enterInEditor());
    expect(none.confirmer.prompts[0]).not.toHaveProperty('rememberable');
  });

  it('is not used when Stephen is set to decline (safety.confirm = "deny"): the same refusal as without the row', async () => {
    const plain = setup({ answer: 'declined', kind: 'deny' });
    const want = await plain.gate.check(enterInEditor());
    expect(want.message).toContain('safety.confirm = "deny"');
    const t = setup({ rows: [row('allow')], answer: 'declined', kind: 'deny' });
    const r = await t.gate.check(enterInEditor());
    expect(r).toEqual(want);
    expect(r).toMatchObject({ allowed: false, confirmation: 'declined' });
    expect(t.audit.entries).toEqual(plain.audit.entries);
  });

  it('counts toward the rate limit like a click on Allow', async () => {
    const t = setup({ rows: [row('allow')], safety: safetyCfg({ maxActionsPerMinute: 2 }) });
    expect((await t.gate.check(enterInEditor())).allowed).toBe(true);
    expect((await t.gate.check(enterInEditor())).allowed).toBe(true);
    const third = await t.gate.check(enterInEditor());
    expect(third.decision.verdict).toBe('deny');
    expect(third.decision.rules).toContain('rate-limit');
    expect(third.allowed).toBe(false);
    expect(t.confirmer.prompts).toHaveLength(0);
  });

  it.each([
    ['in upper case', 'https://CHAT.EXAMPLE.COM/c/1'],
    ['with :443', `https://${HOST}:443/c/1`],
    ['with a trailing dot', `https://${HOST}./c/1`],
  ])('a page address %s is the same host: the saved Allow is used, and with no row the plain host is offered', async (_what, pageUrl) => {
    const saved = setup({ rows: [row('allow')] });
    expect((await saved.gate.check(enterInEditor({ pageUrl }))).confirmation).toBe('approved');
    expect(saved.confirmer.prompts).toHaveLength(0);
    const asked = setup();
    await asked.gate.check(enterInEditor({ pageUrl }));
    expect(asked.confirmer.prompts[0]!.rememberable).toEqual(OFFER);
  });

  it('a question that cannot be shown is not an Allow, also with a saved Allow (wake word)', async () => {
    const t = setup({ rows: [row('allow')], trust: 'wake', answer: () => Promise.reject(new Error('no window')) });
    const r = await t.gate.check(enterInEditor());
    expect(r).toMatchObject({ allowed: false, confirmation: 'unavailable' });
    expect(t.audit.entries[0]!.args).not.toHaveProperty('remembered');
  });

  it('on an ordinary site a private read elsewhere asks once; after that Allow click the saved Allow is used again', async () => {
    const t = setup({ rows: [row('allow')] });
    t.gate.noteRead(MAIL);
    await t.gate.check(enterInEditor());
    expect(t.confirmer.prompts).toHaveLength(1);
    const r = await t.gate.check(enterInEditor());
    expect(r.decision.rules).toEqual(['high-risk-key']);
    expect(r.confirmation).toBe('approved');
    expect(t.confirmer.prompts).toHaveLength(1);
    expect(t.audit.entries[1]!.args).toMatchObject({ remembered: true });
  });

  it('for another host, a parent domain or another rule changes nothing: it asks', async () => {
    for (const r of [row('allow', 'other.example.com'), row('allow', 'example.com'), row('allow', HOST, 'high-risk-click')]) {
      const t = setup({ rows: [r] });
      await t.gate.check(enterInEditor());
      expect(t.confirmer.prompts, JSON.stringify(r)).toHaveLength(1);
      expect(t.confirmer.prompts[0]!.rememberable).toEqual(OFFER);
    }
  });
});

describe('a saved Block (#547)', () => {
  it.each([
    ['at full trust', {}],
    ['for a wake word or phone command', { trust: 'wake' as const }],
  ])('refuses without asking, exactly like a Deny click: %s', async (_what, o) => {
    const clicked = setup({ ...o, answer: 'declined' });
    const want = await clicked.gate.check(enterInEditor());
    expect(want.message).toMatch(/^The user declined: /);
    const t = setup({ ...o, rows: [row('block')] });
    const r = await t.gate.check(enterInEditor());
    expect(t.confirmer.prompts).toHaveLength(0);
    expect(r).toEqual(want);
    expect(r).toMatchObject({ allowed: false, confirmation: 'declined' });
    expect(t.audit.entries[0]).toMatchObject({ confirmation: 'declined', outcome: 'denied', error: want.message, args: { remembered: true } });
    expect(withoutMark(t.audit.entries[0]!)).toEqual(clicked.audit.entries[0]);
  });

  it('refuses with the decline text when Stephen is set to decline, as without the row', async () => {
    const plain = setup({ answer: 'declined', kind: 'deny' });
    const want = await plain.gate.check(enterInEditor());
    const t = setup({ rows: [row('block')], answer: 'declined', kind: 'deny' });
    const r = await t.gate.check(enterInEditor());
    expect(r).toEqual(want);
    expect(t.confirmer.prompts).toHaveLength(0);
    expect(t.audit.entries[0]).toMatchObject({ confirmation: 'declined', outcome: 'denied', args: { remembered: true } });
  });

  it('wins over an Allow row for the same step', async () => {
    const t = setup({ rows: [row('allow'), row('block')] });
    const r = await t.gate.check(enterInEditor());
    expect(r).toMatchObject({ allowed: false, confirmation: 'declined' });
    expect(t.confirmer.prompts).toHaveLength(0);
  });

  it('applies on a private site and to a step that can never be allowed for good', async () => {
    const mail = setup({ rows: [row('block', 'mail.google.com')] });
    expect(await mail.gate.check(enterInEditor({ pageUrl: MAIL }))).toMatchObject({ allowed: false, confirmation: 'declined' });
    expect(mail.confirmer.prompts).toHaveLength(0);
    const up = setup({ rows: [row('block', HOST, 'upload')] });
    const upload = req({ kind: 'upload', tool: 'upload_file', pageUrl: PAGE, element: el({ inputType: 'file', frameUrl: PAGE }), files: ['/x'] });
    expect(await up.gate.check(upload)).toMatchObject({ allowed: false, confirmation: 'declined', decision: { verdict: 'confirm' } });
    expect(up.confirmer.prompts).toHaveLength(0);
  });
});

describe('Block on one send row stops both ways to send (#769)', () => {
  const GEM = 'https://gemini.google.com/app/1';
  const G = 'gemini.google.com';
  const sendClick = (name = 'Send message', pageUrl = GEM) => req({ kind: 'click', tool: 'click', pageUrl, element: button(name, { frameUrl: pageUrl }) });
  const enter = (pageUrl = GEM) => enterInEditor({ pageUrl });
  const key = 'high-risk-key';
  const clickRule = 'high-risk-click';

  it.each([
    ['Enter on Block, a Send click', [row('block', G, key)], sendClick(), {}],
    ['Enter on Block, the click on Allow, a Send click', [row('block', G, key), row('allow', G, clickRule)], sendClick(), {}],
    ['the click on Block, Enter in the chat box', [row('block', G, clickRule)], enter(), {}],
    ['the click on Block, Enter on Allow, Enter in the chat box', [row('block', G, clickRule), row('allow', G, key)], enter(), {}],
    ['a wake word command, a Send click', [row('block', G, key)], sendClick(), { trust: 'wake' as const }],
    ['a wake word command, Enter', [row('block', G, clickRule)], enter(), { trust: 'wake' as const }],
    ['Command Enter with no field in focus', [row('block', G, clickRule)], req({ kind: 'press', tool: 'press_key', key: 'Meta+Enter', focus: 'none', pageUrl: GEM, element: undefined }), {}],
  ])('refuses with no card: %s', async (_what, rows, step, o) => {
    const t = setup({ ...o, rows });
    expect(await t.gate.check(step)).toMatchObject({ allowed: false, confirmation: 'declined' });
    expect(t.confirmer.prompts).toHaveLength(0);
    expect(t.audit.entries[0]!.args).toMatchObject({ remembered: true });
  });

  it.each(['Submit', 'Post', 'Send and delete'])('Enter on Block still asks for a click on "%s"', async (name) => {
    const t = setup({ rows: [row('block', G, key)] });
    await t.gate.check(sendClick(name));
    expect(t.confirmer.prompts).toHaveLength(1);
  });

  it('another host is not touched', async () => {
    const t = setup({ rows: [row('block', G, key), row('block', G, clickRule)] });
    await t.gate.check(sendClick('Send message', 'https://chatgpt.com/c/1'));
    await t.gate.check(enter('https://chatgpt.com/c/1'));
    expect(t.confirmer.prompts).toHaveLength(2);
  });
});

describe('the question says what may be remembered (#547)', () => {
  it('offers the exact host and rule for Enter in a message editor', async () => {
    const t = setup();
    await t.gate.check(enterInEditor());
    expect(t.confirmer.prompts[0]!.rememberable).toEqual(OFFER);
    // The offer needs no list file.
    reads.mockClear();
    const bare = setup({ path: false });
    await bare.gate.check(enterInEditor());
    expect(bare.confirmer.prompts[0]!.rememberable).toEqual(OFFER);
    expect(reads).not.toHaveBeenCalled();
  });

  it('never offers more pairs than the Ask box message may carry', () => {
    expect(REMEMBERABLE_RULES.size).toBeLessThanOrEqual(APP_REMEMBERABLE_MAX);
  });

  const upload = req({ kind: 'upload', tool: 'upload_file', pageUrl: PAGE, element: el({ inputType: 'file', frameUrl: PAGE }), files: ['/x'] });
  it.each<[string, ActionRequest, Partial<SafetySettings>, string, string[]]>([
    ['a click on Send', req({ kind: 'click', pageUrl: PAGE, element: button('Send', { frameUrl: PAGE }) }), {}, HOST, ['high-risk-click']],
    ['Enter in a field inside a form', enterInEditor({}, { tag: 'textarea', inForm: true, formAction: `${PAGE}/delete` }), {}, HOST, ['high-risk-key']],
    ['Enter in a single-line field', enterInEditor({}, { tag: 'input', inputType: 'text', inForm: true }), {}, HOST, ['high-risk-key']],
    ['a never word on the field', enterInEditor({}, { ariaLabel: 'Send money' }), {}, HOST, ['high-risk-key']],
    ['a payment frame', enterInEditor({ pageUrl: 'https://js.stripe.com/v3' }), {}, 'js.stripe.com', ['high-risk-key']],
    ['an http page', enterInEditor({ pageUrl: `http://${HOST}/c/1` }), {}, HOST, ['high-risk-key']],
    ['a page on another port', enterInEditor({ pageUrl: `https://${HOST}:8443/c/1` }), {}, HOST, ['high-risk-key']],
    ['a frame from another host', enterInEditor({}, { frameUrl: 'https://widget.other.com/f' }), {}, HOST, ['high-risk-key']],
    ['mail', enterInEditor({ pageUrl: MAIL }), {}, 'mail.google.com', ['high-risk-key']],
    ["a host on the user's sensitiveDomains", enterInEditor(), { sensitiveDomains: [HOST] }, HOST, ['sensitive-domain', 'high-risk-key']],
    ['an upload', upload, {}, HOST, ['upload']],
  ])('asks and offers nothing for %s, even with an Allow row for every rule that fired', async (_what, request, safety, host, rules) => {
    const t = setup({ rows: [...rules.map((rule) => row('allow', host, rule)), row('allow', 'widget.other.com')], safety: safetyCfg(safety) });
    const r = await t.gate.check(request);
    expect(r.decision.verdict).toBe('confirm');
    expect(r.decision.rules).toEqual(rules);
    expect(t.confirmer.prompts).toHaveLength(1);
    expect(t.confirmer.prompts[0]).not.toHaveProperty('rememberable');
    expect(r.confirmation).toBe('approved');
    expect(t.audit.entries[0]!.args).not.toHaveProperty('remembered');
  });

  it('asks and offers nothing when a second rule fired that has no saved Allow (Enter after a private read elsewhere)', async () => {
    const t = setup({ rows: [row('allow')] });
    t.gate.noteRead(MAIL);
    const r = await t.gate.check(enterInEditor());
    expect(r.decision.verdict).toBe('confirm');
    expect(r.decision.rules).toContain('high-risk-key');
    expect(r.decision.rules.length).toBeGreaterThan(1);
    expect(t.confirmer.prompts).toHaveLength(1);
    expect(t.confirmer.prompts[0]).not.toHaveProperty('rememberable');
    // The approval is the session trust as before, and it is not marked as remembered.
    expect(t.gate.approvedHosts()).toEqual([HOST]);
    expect(t.audit.entries[0]!.args).toMatchObject({ trustedHosts: [HOST] });
    expect(t.audit.entries[0]!.args).not.toHaveProperty('remembered');
  });

  it('a desktop request has no page host: it asks and offers nothing', async () => {
    const t = setup({ rows: [row('allow')] });
    const r = await t.gate.check(enterInEditor({ pageUrl: 'about:blank' }));
    expect(r.decision.verdict).toBe('confirm');
    expect(t.confirmer.prompts).toHaveLength(1);
    expect(t.confirmer.prompts[0]).not.toHaveProperty('rememberable');
  });

  // The window refuses to save these hosts, and a host it cannot read would break the whole question.
  it.each([
    ['a host with an underscore', 'https://my_chat.example.com/c/1'],
    ['an IPv6 address', 'https://[2001:db8::1]/c/1'],
    ['a public page of a site that has a private part', 'https://x.com/home'],
  ])('asks and offers nothing for %s: the window could not save that host', async (_what, pageUrl) => {
    const t = setup();
    const r = await t.gate.check(enterInEditor({ pageUrl }));
    expect(r.decision).toMatchObject({ verdict: 'confirm', rules: ['high-risk-key'] });
    expect(t.confirmer.prompts).toHaveLength(1);
    expect(t.confirmer.prompts[0]).not.toHaveProperty('rememberable');
  });
});

describe('AI chat hosts (owner decision 2026-12-09)', () => {
  const at = (host: string) => `https://${host}/app/1`;

  it.each([...AI_CHAT_HOSTS])('%s: a saved Allow is used with no read and after a read of the same host', async (host) => {
    const t = setup({ rows: [row('allow', host)] });
    expect((await t.gate.check(enterInEditor({ pageUrl: at(host) }))).confirmation).toBe('approved');
    t.gate.noteRead(at(host));
    expect((await t.gate.check(enterInEditor({ pageUrl: at(host) }))).confirmation).toBe('approved');
    expect(t.confirmer.prompts).toHaveLength(0);
    expect(t.audit.entries.map((e) => (e.args as Record<string, unknown>).remembered)).toEqual([true, true]);
  });

  it('after a mail page read it asks again and offers nothing', async () => {
    const t = setup({ rows: [row('allow', 'gemini.google.com')] });
    t.gate.noteRead(MAIL);
    await t.gate.check(enterInEditor({ pageUrl: at('gemini.google.com') }));
    expect(t.confirmer.prompts).toHaveLength(1);
    expect(t.confirmer.prompts[0]).not.toHaveProperty('rememberable');
  });

  it("after a read by one of Stephen's own account tools (Gmail) it asks again and offers nothing", async () => {
    const t = setup({ rows: [row('allow', 'gemini.google.com')] });
    t.gate.notePrivateData('gmail');
    await t.gate.check(enterInEditor({ pageUrl: at('gemini.google.com') }));
    expect(t.confirmer.prompts).toHaveLength(1);
    expect(t.confirmer.prompts[0]).not.toHaveProperty('rememberable');
  });

  it('a private read elsewhere keeps the saved Allow off, also once an Allow click has trusted the chat site', async () => {
    const t = setup({ rows: [row('allow', 'gemini.google.com')] });
    t.gate.noteRead(MAIL);
    // The first Enter asks for the read too; the click on Allow trusts the chat site for this session.
    expect((await t.gate.check(enterInEditor({ pageUrl: at('gemini.google.com') }))).confirmation).toBe('approved');
    const second = await t.gate.check(enterInEditor({ pageUrl: at('gemini.google.com') }));
    // Now only the Enter rule fires, and the row matches it. The mail read still makes Stephen ask.
    expect(second.decision.rules).toEqual(['high-risk-key']);
    expect(t.confirmer.prompts).toHaveLength(2);
    expect(t.confirmer.prompts[1]).not.toHaveProperty('rememberable');
    expect(t.audit.entries.map((e) => (e.args as Record<string, unknown>).remembered)).toEqual([undefined, undefined]);
  });

  it("a read by one of Stephen's own account tools (Gmail) keeps the saved Allow off, also once the chat site is trusted", async () => {
    const t = setup({ rows: [row('allow', 'gemini.google.com')] });
    t.gate.notePrivateData('gmail');
    expect((await t.gate.check(enterInEditor({ pageUrl: at('gemini.google.com') }))).confirmation).toBe('approved');
    const second = await t.gate.check(enterInEditor({ pageUrl: at('gemini.google.com') }));
    // Only the Enter rule fires now, and the row matches it. The Gmail read still makes Stephen ask.
    expect(second.decision.rules).toEqual(['high-risk-key']);
    expect(t.confirmer.prompts).toHaveLength(2);
    expect(t.confirmer.prompts[1]).not.toHaveProperty('rememberable');
    expect(t.audit.entries.map((e) => (e.args as Record<string, unknown>).remembered)).toEqual([undefined, undefined]);
  });

  it('with no read and no row it offers the pair', async () => {
    const t = setup();
    await t.gate.check(enterInEditor({ pageUrl: at('gemini.google.com') }));
    expect(t.confirmer.prompts[0]!.rememberable).toEqual([{ host: 'gemini.google.com', rule: 'high-risk-key' }]);
  });
});

describe('the line that says why Always allow is missing (#769)', () => {
  const GEM = 'https://gemini.google.com/app/1';
  const GPT = 'https://chatgpt.com/c/1';
  const line = (site: string) => `Always allow is not offered, because Stephen read ${site} earlier in this chat.`;
  const gptBox = () => el({ ref: 'z1:e4', tag: 'div', role: 'textbox', inputType: null, isEditable: true, ariaLabel: 'Message', frameUrl: GPT });
  const gptSend = (name = 'Send message') =>
    req({ kind: 'click', tool: 'click', tab: 'z1', pageUrl: GPT, element: button(name, { ref: 'z1:e7', text: null, frameUrl: GPT, composer: { tie: 'near', element: gptBox() } }) });

  it('a Send click on a second AI chat names the first one, and still offers nothing', async () => {
    const t = setup();
    t.gate.noteRead(GEM);
    t.gate.noteTyped('z1', 'z1:e4', GPT);
    await t.gate.check(gptSend());
    expect(t.confirmer.prompts[0]).not.toHaveProperty('rememberable');
    expect(t.confirmer.prompts[0]!.noOffer).toBe(line('gemini.google.com'));
  });

  it('text and Enter as one step gets it too, also with the row on Allow, and typing alone does not', async () => {
    const t = setup({ rows: [row('allow', 'gemini.google.com')] });
    t.gate.noteRead(GPT);
    const type = (key?: string) => enterInEditor({ kind: 'type', tool: 'type', text: 'hi', key, focus: undefined, pageUrl: GEM });
    const sent = await t.gate.check(type('Enter'));
    expect(sent.decision.rules).toEqual(expect.arrayContaining(['cross-site-typing', 'high-risk-key']));
    expect(t.confirmer.prompts[0]!.noOffer).toBe(line('chatgpt.com'));
    const typed = await t.gate.check(type());
    expect(typed.decision.rules).toEqual(['cross-site-typing']);
    expect(t.confirmer.prompts[1]).not.toHaveProperty('noOffer');
  });

  it('is not there when the read is not the reason', async () => {
    const own = setup(); // Only this chat was read: Always allow is offered.
    own.gate.noteRead(GEM);
    await own.gate.check(enterInEditor({ pageUrl: GEM }));
    expect(own.confirmer.prompts[0]!.rememberable).toHaveLength(1);
    expect(own.confirmer.prompts[0]).not.toHaveProperty('noOffer');
    const never = setup(); // A step that is never offered, read or not.
    never.gate.noteRead(GEM);
    never.gate.noteTyped('z1', 'z1:e4', GPT);
    await never.gate.check(gptSend('Delete chat'));
    const wake = setup({ trust: 'wake' });
    wake.gate.noteRead(GPT);
    await wake.gate.check(enterInEditor({ pageUrl: GEM }));
    for (const t of [never, wake]) {
      expect(t.confirmer.prompts).toHaveLength(1);
      expect(t.confirmer.prompts[0]).not.toHaveProperty('noOffer');
    }
  });
});

describe('the saved list file (#547)', () => {
  it('is read again on every check, so a change applies to the next step', async () => {
    const t = setup();
    await t.gate.check(enterInEditor());
    expect(t.confirmer.prompts).toHaveLength(1);
    expect(writePermissions(t.path, [row('allow')])).toBe('saved');
    expect((await t.gate.check(enterInEditor())).confirmation).toBe('approved');
    expect(t.confirmer.prompts).toHaveLength(1);
    expect(writePermissions(t.path, [])).toBe('saved');
    await t.gate.check(enterInEditor());
    expect(t.confirmer.prompts).toHaveLength(2);
    expect(writePermissions(t.path, [row('block')])).toBe('saved');
    expect((await t.gate.check(enterInEditor())).confirmation).toBe('declined');
    expect(t.confirmer.prompts).toHaveLength(2);
    expect(reads).toHaveBeenCalledTimes(4);
  });

  const good = JSON.stringify([row('allow')]);
  it.each<[string, (p: string) => void]>([
    ['bad JSON', (p) => writeFileSync(p, '[{"host":', { mode: 0o600 })],
    ['an unknown key', (p) => writeFileSync(p, JSON.stringify([{ ...row('allow'), note: 'x' }]), { mode: 0o600 })],
    ['a file others can read', (p) => {
      writeFileSync(p, good);
      chmodSync(p, 0o644);
    }],
    ['a symlink', (p) => {
      writeFileSync(`${p}.real`, good, { mode: 0o600 });
      symlinkSync(`${p}.real`, p);
    }],
    ['more than 200 rows', (p) => writeFileSync(p, JSON.stringify(Array.from({ length: MAX_PERMISSION_ROWS + 1 }, (_, i) => row('allow', i === 0 ? HOST : `h${i}.example.com`))), { mode: 0o600 })],
  ])('%s reads as no rows, so the gate asks', async (_what, make) => {
    const t = setup();
    make(t.path);
    await t.gate.check(enterInEditor());
    expect(t.confirmer.prompts).toHaveLength(1);
    expect(t.audit.entries[0]!.args).not.toHaveProperty('remembered');
  });

  it('is not read for a step the policy refuses or allows outright, and no row changes that', async () => {
    const t = setup({ rows: [row('allow', 'example.com', 'secret-field'), row('allow', 'example.com'), row('block', 'example.com')] });
    const denied = await t.gate.check(req({ kind: 'type', element: el({ inputType: 'password', name: 'Password' }), text: 'hunter2' }));
    expect(denied).toMatchObject({ allowed: false, confirmation: 'not-needed', decision: { verdict: 'deny' } });
    const allowed = await t.gate.check(req({ kind: 'type', tool: 'type', element: el({ name: 'Subject' }), text: 'Numbers' }));
    expect(allowed).toMatchObject({ allowed: true, confirmation: 'not-needed', decision: { verdict: 'allow' } });
    expect(reads).not.toHaveBeenCalled();
    expect(t.confirmer.prompts).toHaveLength(0);
    for (const e of t.audit.entries) expect(e.args).not.toHaveProperty('remembered');
  });

  it('createSafety reads <home>/permissions.json', async () => {
    const home = mkdtempSync(join(dir, 'home-'));
    expect(writePermissions(join(home, PERMISSIONS_FILE), [row('allow')])).toBe('saved');
    const confirmer = new FakeConfirmer('declined');
    const { gate } = createSafety(resolvedConfig(home), { confirmer });
    expect(await gate.check(enterInEditor())).toMatchObject({ allowed: true, confirmation: 'approved' });
    expect(confirmer.prompts).toHaveLength(0);
  });
});

describe('a local address and a saved choice (#547, #713)', () => {
  const LOCAL = '192.168.1.1';
  const enterThere = () => enterInEditor({ pageUrl: `https://${LOCAL}/chat` });

  it('the local address rule is not one a saved choice may cover', () => {
    expect(REMEMBERABLE_RULES.has('local-address')).toBe(false);
  });

  it('a saved Allow does not answer the local address question: it asks, and offers nothing to remember', async () => {
    const t = setup({ rows: [row('allow', LOCAL)] });
    const r = await t.gate.check(enterThere());
    expect(r.decision.rules).toEqual(expect.arrayContaining(['high-risk-key', 'local-address']));
    expect(t.confirmer.prompts).toHaveLength(1);
    expect(t.confirmer.prompts[0]).not.toHaveProperty('rememberable');
    expect(t.audit.entries[0]!.args).not.toHaveProperty('remembered');
  });

  it('a hand-made Allow row for the local address rule is not used', async () => {
    const t = setup({ rows: [row('allow', LOCAL), row('allow', LOCAL, 'local-address')] });
    await t.gate.check(enterThere());
    expect(t.confirmer.prompts).toHaveLength(1);
    expect(t.audit.entries[0]!.args).not.toHaveProperty('remembered');
  });

  it('a saved Block there refuses without asking', async () => {
    const t = setup({ rows: [row('block', LOCAL)] });
    expect(await t.gate.check(enterThere())).toMatchObject({ allowed: false, confirmation: 'declined' });
    expect(t.confirmer.prompts).toHaveLength(0);
    expect(t.audit.entries[0]).toMatchObject({ args: { remembered: true } });
  });

  it('also once the owner said that address: a local page counts as private, so it still asks and offers nothing', async () => {
    const t = setup({ rows: [row('allow', LOCAL)], said: [LOCAL] });
    const r = await t.gate.check(enterThere());
    expect(r.decision.rules).toEqual(['high-risk-key']);
    expect(t.confirmer.prompts).toHaveLength(1);
    expect(t.confirmer.prompts[0]).not.toHaveProperty('rememberable');
    expect(t.audit.entries[0]!.args).not.toHaveProperty('remembered');
  });

  it("on one of Stephen's own test pages too: a local address never uses a saved Allow and offers nothing", async () => {
    const SELF = '127.0.0.1';
    const t = setup({ rows: [row('allow', SELF)], selfPages: [SELF] });
    const r = await t.gate.check(enterInEditor({ pageUrl: `https://${SELF}/chat` }));
    expect(r.decision.rules).toEqual(['high-risk-key']);
    expect(t.confirmer.prompts).toHaveLength(1);
    expect(t.confirmer.prompts[0]).not.toHaveProperty('rememberable');
    expect(t.audit.entries[0]!.args).not.toHaveProperty('remembered');
  });
});

describe('the gate only reads the saved list (#547)', () => {
  it('the file is byte for byte the same after a saved Allow is used, a saved Block refuses and a step asks', async () => {
    const BLOCKED = 'other.example.com';
    const t = setup({ rows: [row('allow'), row('block', BLOCKED)] });
    const before = readFileSync(t.path);
    expect(await t.gate.check(enterInEditor())).toMatchObject({ allowed: true });
    expect(await t.gate.check(enterInEditor({ pageUrl: `https://${BLOCKED}/c/1` }))).toMatchObject({ allowed: false, confirmation: 'declined' });
    await t.gate.check(enterInEditor({ pageUrl: 'https://third.example.com/c/1' }));
    expect(t.confirmer.prompts).toHaveLength(1);
    expect(readFileSync(t.path).equals(before)).toBe(true);
  });
});

describe('the Send click record (#547, owner decision 2026-12-16)', () => {
  const GEM = 'https://gemini.google.com/app/1';
  const BOX = 'z1:e4';
  const box = (tab = 'z1') => el({ ref: `${tab}:e4`, tag: 'div', role: 'textbox', inputType: null, isEditable: true, ariaLabel: 'Enter a prompt', frameUrl: GEM });
  const click = (tab = 'z1'): ActionRequest =>
    req({ kind: 'click', tool: 'click', tab, pageUrl: GEM, element: button('Send message', { ref: `${tab}:e7`, text: null, frameUrl: GEM, composer: { tie: 'near', element: box(tab) } }) });
  const clickRow = row('allow', 'gemini.google.com', 'high-risk-click');
  const enterThere = (o: Partial<ActionRequest> = {}) => enterInEditor({ pageUrl: GEM, tab: 'z1', ...o }, { frameUrl: GEM, ref: BOX });

  it('one finished type covers one click, and only on its tab', async () => {
    const t = setup({ rows: [clickRow] });
    t.gate.noteTyped(BOX.split(':')[0]!, BOX, GEM);
    const r = await t.gate.check(click());
    expect(r).toMatchObject({ allowed: true, confirmation: 'approved' });
    expect(t.confirmer.prompts).toHaveLength(0);
    expect(t.audit.entries[0]!.args).toMatchObject({ rules: ['high-risk-click'], remembered: true });
    // The click's own check used the record up.
    await t.gate.check(click());
    expect(t.confirmer.prompts).toHaveLength(1);
    // A record on z1 does not cover z2, and a check on z2 does not clear z1.
    t.gate.noteTyped('z1', BOX, GEM);
    await t.gate.check(click('z2'));
    expect(t.confirmer.prompts).toHaveLength(2);
    await t.gate.check(click());
    expect(t.confirmer.prompts).toHaveLength(2);
  });

  it('with no record the click asks and offers nothing for the click', async () => {
    const t = setup();
    await t.gate.check(click());
    expect(t.confirmer.prompts).toHaveLength(1);
    expect(t.confirmer.prompts[0]).not.toHaveProperty('rememberable');
    const typed = setup();
    typed.gate.noteTyped('z1', BOX, GEM);
    await typed.gate.check(click());
    expect(typed.confirmer.prompts[0]!.rememberable).toEqual([{ host: 'gemini.google.com', rule: 'high-risk-click' }]);
  });

  const between: Array<[string, SetupOptions, ActionRequest]> = [
    ['an approved Enter', {}, enterThere()],
    ['a declined Enter (the #753 Deny case)', { answer: 'declined' }, enterThere()],
    ['an Enter with no one to ask', { answer: async () => { throw new Error('gone'); } }, enterThere()],
    ['an upload a Block row refuses', { rows: [clickRow, row('block', 'gemini.google.com', 'upload')] }, req({ kind: 'upload', tool: 'upload_file', tab: 'z1', pageUrl: GEM, files: ['/x'], element: el({ inputType: 'file', frameUrl: GEM }) })],
    ['a step the policy denies', {}, req({ kind: 'type', tool: 'type', tab: 'z1', pageUrl: GEM, text: 'x', element: el({ ref: 'z1:e9', inputType: 'password', frameUrl: GEM }) })],
    ['a step allowed without asking', {}, req({ kind: 'scroll', tool: 'scroll', tab: 'z1', pageUrl: GEM })],
    ['a navigation', {}, req({ kind: 'navigate', tool: 'navigate', tab: 'z1', pageUrl: GEM, targetUrl: 'https://gemini.google.com/app/2' })],
  ];
  it.each(between)('is cleared by %s on that tab', async (_why, o, step) => {
    const t = setup({ rows: [clickRow], ...o });
    t.gate.noteTyped('z1', BOX, GEM);
    await t.gate.check(step);
    const before = t.confirmer.prompts.length;
    const r = await t.gate.check(click());
    expect(t.confirmer.prompts.length).toBe(before + 1);
    expect(t.audit.entries.at(-1)!.args).not.toHaveProperty('remembered');
  });

  it('is not cleared by a read', async () => {
    const t = setup({ rows: [clickRow] });
    t.gate.noteTyped('z1', BOX, GEM);
    await t.gate.check(req({ kind: 'read', tool: 'snapshot', tab: 'z1', pageUrl: GEM }));
    await t.gate.check(click());
    expect(t.confirmer.prompts).toHaveLength(0);
  });

  it('does not cover a click after the page URL changed', async () => {
    const t = setup({ rows: [clickRow] });
    t.gate.noteTyped('z1', BOX, 'https://gemini.google.com/app/0');
    await t.gate.check(click());
    expect(t.confirmer.prompts).toHaveLength(1);
  });

  it('is never used by a wake word command or in "deny" mode', async () => {
    const wake = setup({ rows: [clickRow], trust: 'wake' });
    wake.gate.noteTyped('z1', BOX, GEM);
    await wake.gate.check(click());
    expect(wake.confirmer.prompts).toHaveLength(1);
    const deny = setup({ rows: [clickRow], kind: 'deny', answer: 'declined' });
    deny.gate.noteTyped('z1', BOX, GEM);
    expect(await deny.gate.check(click())).toMatchObject({ allowed: false, confirmation: 'declined' });
  });

  it('is not part of the session state', () => {
    const t = setup();
    t.gate.noteTyped('z1', BOX, GEM);
    expect(JSON.stringify(t.gate.exportState())).not.toContain(BOX);
  });
});

describe('a saved Send row and the Stop button (#774)', () => {
  const GEMINI = 'https://gemini.google.com/app';
  const box = el({ ref: 'z1:e1', tag: 'div', role: 'textbox', inputType: null, name: 'Enter a prompt', isEditable: true, frameUrl: GEMINI });
  // Same element, same chat box, right after a type: only the label differs.
  const chatButton = (name: string) =>
    req({ pageUrl: GEMINI, element: button(name, { ref: 'z1:e2', frameUrl: GEMINI, composer: { tie: 'near', element: box } }) });

  it('Always allow for Send presses Send with no card, and never covers the button once it reads Stop', async () => {
    const path = join(dir, `perm-${++n}.json`);
    expect(writePermissions(path, [row('allow', 'gemini.google.com', 'high-risk-click'), row('allow', 'gemini.google.com', 'high-risk-key')])).toBe('saved');
    const confirmer = new FakeConfirmer('declined');
    const gate = new SafetyGate({ safety: safetyCfg(), confirmer, audit: new MemAudit(), now: () => 1_000_000, permissionsPath: path });

    gate.noteTyped('z1', 'z1:e1', GEMINI);
    expect((await gate.check(chatButton('Send message'))).allowed).toBe(true);
    expect(confirmer.prompts).toHaveLength(0);

    let asked = 0;
    for (const name of ['Stop', 'Stop response', 'Antwort stoppen', '응답 중지']) {
      gate.noteTyped('z1', 'z1:e1', GEMINI);
      const g = await gate.check(chatButton(name));
      expect(g.allowed, name).toBe(false);
      expect(confirmer.prompts, name).toHaveLength(++asked);
      expect(confirmer.prompts.at(-1)!.rememberable, name).toBeUndefined();
    }
  });
});
