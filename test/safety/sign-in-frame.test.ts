/**
 * Always allow (#547), [DEV REVIEW]: the Google sign-in frame inside a private Gemini page counts as part of that page.
 * Before, the hidden frame on Gemini was noted as a second private site, so typing in Gemini itself fired
 * cross-site-typing and no Always allow was offered there. On a page that is not private the frame still counts,
 * and so it does on every other private page (Gmail, Docs, another company's page), and on Gemini over http or on a port.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { isSignInFrameOfPrivatePage, SIGN_IN_FRAME_HOST, SIGN_IN_FRAME_PAGE_HOST } from '../../src/safety/egress.js';
import { SafetyGate } from '../../src/safety/gate.js';
import { compileLists, isPrivateUrl } from '../../src/safety/policy.js';
import { AI_CHAT_HOSTS, writePermissions, type RememberedRow } from '../../src/safety/remembered.js';
import type { ActionRequest, AuditEntry, IAuditLog } from '../../src/types.js';
import { el, FakeConfirmer, req, safetyCfg } from './fixtures.js';

const lists = compileLists(safetyCfg());
const isPrivate = (u: string): boolean => isPrivateUrl(u, lists);
const GEMINI = 'https://gemini.google.com/app';
const FRAME = 'https://accounts.google.com/RotateCookiesPage?og_pid=1&rot=3';
const YOUTUBE = 'https://www.youtube.com/watch?v=abc';
const NOTION = 'https://www.notion.so/team/Roadmap-0123456789abcdef0123456789abcdef';
const GMAIL = 'https://mail.google.com/mail/u/0/';
const DOC_A = 'https://docs.google.com/document/d/AAAA/edit';
const DOC_B = 'https://docs.google.com/document/d/BBBB/edit';
const covered = (frame: string, pages: string[]): boolean => isSignInFrameOfPrivatePage(frame, pages, isPrivate);

describe('isSignInFrameOfPrivatePage', () => {
  it('the sign-in host is the exact Google one, and it is a private source of its own', () => {
    expect(SIGN_IN_FRAME_HOST).toBe('accounts.google.com');
    expect(isPrivate(FRAME)).toBe(true);
    expect(isPrivate(GEMINI)).toBe(true);
    expect(isPrivate(YOUTUBE)).toBe(false);
  });

  it('true for the frame inside a private Gemini page, whatever its path', () => {
    expect(covered(FRAME, [GEMINI])).toBe(true);
    expect(covered('https://accounts.google.com/', [GEMINI])).toBe(true);
    expect(covered('https://ACCOUNTS.google.com./gsi/iframe', ['https://GEMINI.google.com./app'])).toBe(true);
    expect(SIGN_IN_FRAME_PAGE_HOST).toBe('gemini.google.com');
    expect(AI_CHAT_HOSTS.has(SIGN_IN_FRAME_PAGE_HOST)).toBe(true);
    expect(covered(FRAME, [GEMINI, 'https://gemini.google.com/app/abc'])).toBe(true);
  });

  it('false on a page that is not private: there the frame is the only private read', () => {
    expect(covered(FRAME, [YOUTUBE])).toBe(false);
    expect(covered(FRAME, ['https://example.com/'])).toBe(false);
  });

  it('false on a private page of another company, even when it embeds the frame', () => {
    expect(isPrivate(NOTION)).toBe(true);
    expect(covered(FRAME, [NOTION])).toBe(false);
    expect(covered(FRAME, ['https://app.slack.com/client/T1/C1'])).toBe(false);
    expect(covered(FRAME, [GEMINI, NOTION])).toBe(false);
  });

  it.each([
    'http://gemini.google.com/app',
    'http://gemini.google.com:8080/app',
    'https://gemini.google.com:8443/app',
    'https://user@gemini.google.com/app',
    'https://user:pw@gemini.google.com/app',
    'blob:https://gemini.google.com/1234',
    'https://gemini.google.com.evil.example/app',
    'https://notgoogle.com/app',
    'https://google.com.evil.example/',
    'https://www.google.co.uk/',
    'https://mail.google.com/mail/u/0/',
    'https://docs.google.com/document/d/AAAA/edit',
    'https://drive.google.com/drive/my-drive',
    'https://calendar.google.com/calendar/u/0/r',
    'https://myaccount.google.com/',
    'https://www.google.com/search?q=cats',
    'https://google.com/',
    'https://sub.gemini.google.com/app',
    'https://xgemini.google.com/app',
  ])('false when the page is not https Gemini on the default port, even if a list calls it private: %s', (page) => {
    const anything = (): boolean => true;
    expect(isSignInFrameOfPrivatePage(FRAME, [page], anything)).toBe(false);
    expect(isSignInFrameOfPrivatePage(FRAME, [GEMINI, page], anything)).toBe(false);
  });

  it('Gemini still has to be private, and the other private Google pages are not covered', () => {
    expect(isSignInFrameOfPrivatePage(FRAME, [GEMINI], () => true)).toBe(true);
    expect(isSignInFrameOfPrivatePage(FRAME, [GEMINI], () => false)).toBe(false);
    expect(isPrivate(GMAIL)).toBe(true);
    expect(isPrivate(DOC_A)).toBe(true);
    expect(covered(FRAME, [GMAIL])).toBe(false);
    expect(covered(FRAME, [DOC_A])).toBe(false);
    expect(covered(FRAME, [GEMINI, GMAIL])).toBe(false);
  });

  it('false when the page was on any other address during the read', () => {
    expect(covered(FRAME, [GEMINI, YOUTUBE])).toBe(false);
    expect(covered(FRAME, [GEMINI, 'about:blank'])).toBe(false);
    expect(covered(FRAME, [GEMINI, 'not a url'])).toBe(false);
    expect(covered(FRAME, [GEMINI, 'file:///Users/me/notes.html'])).toBe(false);
  });

  it('false with no page, and when the sign-in page is the page itself', () => {
    expect(covered(FRAME, [])).toBe(false);
    expect(covered(FRAME, [FRAME])).toBe(false);
    expect(covered(FRAME, [GEMINI, FRAME])).toBe(false);
    expect(covered(FRAME, ['https://accounts.google.com/signin'])).toBe(false);
  });

  it.each([
    'https://myaccount.google.com/',
    'https://accounts.google.com.evil.example/RotateCookiesPage',
    'https://xaccounts.google.com/',
    'https://sub.accounts.google.com/',
    'https://accounts.youtube.com/',
    'https://login.microsoftonline.com/',
    'https://mail.google.com/mail/u/0/',
    'http://accounts.google.com/',
    'https://accounts.google.com:8443/',
    'https://user@accounts.google.com/',
    'blob:https://accounts.google.com/1234',
    'not a url',
    '',
  ])('false for any other frame: %s', (frame) => {
    expect(covered(frame, [GEMINI])).toBe(false);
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

const dir = mkdtempSync(join(tmpdir(), 'stephen-sign-in-frame-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
let files = 0;

/** A real gate. `rows`: the saved choices it starts with. */
function gateWith(rows?: RememberedRow[]) {
  const confirmer = new FakeConfirmer('approved', 'fake');
  let permissionsPath = '/nonexistent/stephen-test/permissions.json';
  if (rows) {
    permissionsPath = join(dir, `permissions-${++files}.json`);
    expect(writePermissions(permissionsPath, rows)).toBe('saved');
  }
  const gate = new SafetyGate({ safety: safetyCfg(), confirmer, audit: new MemAudit(), now: () => 1_000_000, permissionsPath });
  return { gate, confirmer };
}

/** What the server does after a read: note the page and each frame, but not a frame the rule covers. */
function noteReadOf(gate: SafetyGate, page: string, frames: string[]): void {
  for (const u of [page, ...frames]) {
    if (isSignInFrameOfPrivatePage(u, [page], (p) => gate.isPrivate(p))) continue;
    gate.noteRead(u);
  }
}

function enterIn(pageUrl: string, over: Partial<ActionRequest> = {}): ActionRequest {
  return req({
    kind: 'press',
    tool: 'press_key',
    key: 'Enter',
    focus: 'element',
    pageUrl,
    element: el({ tag: 'div', role: 'textbox', inputType: null, isEditable: true, ariaLabel: 'Message', frameUrl: pageUrl }),
    ...over,
  });
}
/** The type tool writing a prompt and sending it with Enter in one step. */
const TYPE_AND_SEND: Partial<ActionRequest> = { kind: 'type', tool: 'type', text: 'what is the capital of France', focus: undefined };

describe('with the real gate', () => {
  it('the cause: the frame noted as its own read leaves Gemini nothing to remember, and typing there is a cross-site step', async () => {
    const pressed = gateWith();
    pressed.gate.noteRead(GEMINI);
    pressed.gate.noteRead(FRAME);
    const p = await pressed.gate.check(enterIn(GEMINI));
    expect(p.decision.rules).toEqual(['high-risk-key']);
    expect(pressed.confirmer.prompts[0]).not.toHaveProperty('rememberable');

    const typed = gateWith();
    typed.gate.noteRead(GEMINI);
    typed.gate.noteRead(FRAME);
    const t = await typed.gate.check(enterIn(GEMINI, TYPE_AND_SEND));
    expect(t.decision.rules).toEqual(expect.arrayContaining(['high-risk-key', 'cross-site-typing']));
    expect(typed.confirmer.prompts[0]).not.toHaveProperty('rememberable');
  });

  it.each([
    ['Enter', {}],
    ['the type tool with Enter', TYPE_AND_SEND],
  ])('after a read of Gemini with its sign-in frame, %s in Gemini asks once and offers Always allow', async (_name, over) => {
    const { gate, confirmer } = gateWith();
    noteReadOf(gate, GEMINI, [FRAME]);
    const r = await gate.check(enterIn(GEMINI, over));
    expect(r.decision).toMatchObject({ verdict: 'confirm', rules: ['high-risk-key'] });
    expect(confirmer.prompts[0]!.rememberable).toEqual([{ host: 'gemini.google.com', rule: 'high-risk-key' }]);
  });

  it('typing on another site after that read still asks: the Gemini read itself arms the taint', async () => {
    const { gate } = gateWith();
    noteReadOf(gate, GEMINI, [FRAME]);
    expect(gate.wasRead(GEMINI)).toBe(true);
    const other = 'https://forum.example.com/new';
    const d = gate.evaluate(req({ kind: 'type', tool: 'type', pageUrl: other, text: 'hello', element: el({ frameUrl: other }) }));
    expect(d.verdict).toBe('confirm');
    expect(d.rules).toContain('cross-site-typing');
  });

  it('what the rule gives up, pinned: with a saved Always allow row, Enter in Gemini after that read is not asked; with the frame noted it is', async () => {
    const rows: RememberedRow[] = [{ host: 'gemini.google.com', rule: 'high-risk-key', choice: 'allow', since: '2026-12-13' }];
    const skipped = gateWith(rows);
    noteReadOf(skipped.gate, GEMINI, [FRAME]);
    const a = await skipped.gate.check(enterIn(GEMINI));
    expect(a.allowed).toBe(true);
    expect(skipped.confirmer.prompts).toHaveLength(0);

    const noted = gateWith(rows);
    noted.gate.noteRead(GEMINI);
    noted.gate.noteRead(FRAME);
    await noted.gate.check(enterIn(GEMINI));
    expect(noted.confirmer.prompts).toHaveLength(1);
  });

  it('a Google Doc is not covered: the frame is noted, and a link with data to another doc on the same host still asks', () => {
    const { gate } = gateWith();
    noteReadOf(gate, DOC_A, [FRAME]);
    expect(gate.wasRead(FRAME)).toBe(true);
    const d = gate.evaluate(req({ kind: 'navigate', pageUrl: DOC_A, targetUrl: `${DOC_B}?x=${'secret'.repeat(8)}` }));
    expect(d.verdict).toBe('confirm');
    expect(d.rules).toContain('cross-site-navigate');
    const t = gate.evaluate(req({ kind: 'type', tool: 'type', pageUrl: DOC_B, text: 'hello', element: el({ frameUrl: DOC_B }) }));
    expect(t.rules).toContain('cross-site-typing');
  });

  it.each([
    ['a private page of another company', NOTION],
    ['Gmail', GMAIL],
    ['Gemini over http on a port', 'http://gemini.google.com:8080/app'],
  ])('on %s the frame still counts: it is noted, and typing on that page is a cross-site step', (_name, page) => {
    const { gate } = gateWith();
    noteReadOf(gate, page, [FRAME]);
    expect(gate.wasRead(FRAME)).toBe(true);
    const d = gate.evaluate(req({ kind: 'type', tool: 'type', pageUrl: page, text: 'hello', element: el({ frameUrl: page }) }));
    expect(d.verdict).toBe('confirm');
    expect(d.rules).toContain('cross-site-typing');
  });

  it('on YouTube the frame still counts, as before (issue 50 is not changed here)', () => {
    const { gate } = gateWith();
    noteReadOf(gate, YOUTUBE, [FRAME]);
    expect(gate.wasRead(FRAME)).toBe(true);
    const d = gate.evaluate(req({ kind: 'type', tool: 'type', pageUrl: YOUTUBE, text: 'hello', element: el({ frameUrl: YOUTUBE }) }));
    expect(d.rules).toContain('cross-site-typing');
  });
});
