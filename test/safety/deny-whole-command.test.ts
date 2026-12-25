/** One Deny counts for the whole command (#769, docs/design/AI-CHAT-ASKS.md case 5), [DEV REVIEW]. */
import { describe, expect, it } from 'vitest';
import { SafetyGate } from '../../src/safety/gate.js';
import type { ActionRequest, AuditEntry, ConfirmOutcome } from '../../src/types.js';
import { button, el, FakeConfirmer, req, safetyCfg } from './fixtures.js';

const GEMINI = 'https://gemini.google.com/app';
const MAIL = 'https://mail.google.com/mail/u/0/';
const PAGE = 'https://example.com/page';

function setup(answer: ConfirmOutcome = 'declined', kind?: string) {
  const confirmer = new FakeConfirmer(answer);
  if (kind) Object.defineProperty(confirmer, 'kind', { value: kind });
  const entries: Omit<AuditEntry, 'ts'>[] = [];
  const audit = { append: async (e: Omit<AuditEntry, 'ts'>) => void entries.push(e), recent: async () => [] };
  const cmd: { id: string | undefined } = { id: 'h_00000000000000aa' };
  const gate = new SafetyGate({ safety: safetyCfg(), confirmer, audit, now: () => 1_000_000, commandId: () => cmd.id });
  return { gate, confirmer, entries, cmd, cards: () => confirmer.prompts.length };
}

const typing = (text: string, pageUrl = GEMINI): ActionRequest =>
  req({ kind: 'type', tool: 'type', text, pageUrl, element: el({ tag: 'div', inputType: null, frameUrl: pageUrl }) });
const enter = (pageUrl = PAGE): ActionRequest =>
  req({ kind: 'press', tool: 'press_key', key: 'Enter', focus: 'element', pageUrl, element: el({ tag: 'div', inputType: null, frameUrl: pageUrl }) });
const click = (name: string, pageUrl = PAGE): ActionRequest => req({ pageUrl, element: button(name, { frameUrl: pageUrl }) });

describe('after a Deny, in the same command', () => {
  it('the same kind of step on that site is refused with no card, also with another text', async () => {
    const t = setup();
    t.gate.noteRead(MAIL);
    await t.gate.check(typing('hello'));
    expect(t.gate.deniedThisCommand(typing('other words'))).toBe(true);
    const again = await t.gate.check(typing('other words'));
    expect(t.cards()).toBe(1);
    expect(again).toMatchObject({ allowed: false, confirmation: 'declined', decision: { verdict: 'confirm' } });
    expect(again.message).toContain('did not ask again');
    expect(t.entries[0]!.args).not.toHaveProperty('deniedBefore');
    expect(t.entries[1]).toMatchObject({ outcome: 'denied', confirmation: 'declined', args: { deniedBefore: true } });
  });

  it.each([
    ['Enter, then the Send button', enter(), click('Send')],
    ['the Send button, then Enter', click('Send'), enter()],
    ['Delete, then Send', click('Delete'), click('Send')],
    ['Delete, then the delete shortcut', click('Delete'), req({ kind: 'press', tool: 'press_key', key: 'Delete', focus: 'none' })],
  ])('another way to send, submit or delete is refused too: %s', async (_n, first, second) => {
    const t = setup();
    await t.gate.check(first);
    const g = await t.gate.check(second);
    expect(g.decision.verdict).toBe('confirm');
    expect(g.allowed).toBe(false);
    expect(t.cards()).toBe(1);
  });

  it('a denied link counts for the site it leads to', async () => {
    const t = setup();
    t.gate.noteRead(MAIL);
    const href = 'https://evil.example/482913';
    await t.gate.check(req({ element: el({ role: 'link', tag: 'a', name: 'Next', isEditable: false, href }) }));
    await t.gate.check(req({ kind: 'navigate', tool: 'navigate', targetUrl: href }));
    expect(t.cards()).toBe(1);
  });

  it('a step that needs no question still runs', async () => {
    const t = setup();
    await t.gate.check(click('Send'));
    expect((await t.gate.check(click('Show more'))).allowed).toBe(true);
  });
});

describe('what still asks', () => {
  it.each<[string, ActionRequest, ActionRequest]>([
    ['another site', click('Send'), click('Send', 'https://other.example/')],
    ['another kind of step', click('Send'), req({ kind: 'upload', tool: 'upload_file', files: ['/tmp/a'], element: el() })],
  ])('%s', async (_n, first, second) => {
    const t = setup();
    await t.gate.check(first);
    await t.gate.check(second);
    expect(t.cards()).toBe(2);
  });

  it('a new command, and a client with no command id', async () => {
    const t = setup();
    await t.gate.check(click('Send'));
    t.cmd.id = 'h_00000000000000bb';
    await t.gate.check(click('Send'));
    expect(t.cards()).toBe(2);
    t.cmd.id = undefined;
    await t.gate.check(click('Send'));
    await t.gate.check(click('Send'));
    expect(t.cards()).toBe(4);
  });

  it('a late step of the older command does not clear the Deny of the newer one', async () => {
    const t = setup();
    await t.gate.check(click('Send'));
    t.cmd.id = 'h_00000000000000bb';
    await t.gate.check(click('Send', 'https://other.example/'));
    t.cmd.id = 'h_00000000000000aa';
    await t.gate.check(click('Send'));
    expect(t.cards()).toBe(2);
  });

  it.each<[string, ConfirmOutcome, string | undefined]>([
    ['Allow', 'approved', undefined],
    ['no way to ask', 'unavailable', undefined],
    ['confirm "deny"', 'declined', 'deny'],
  ])('%s is not a Deny', async (_n, answer, kind) => {
    const t = setup(answer, kind);
    await t.gate.check(click('Send'));
    expect(t.gate.deniedThisCommand(click('Send'))).toBe(false);
  });
});
