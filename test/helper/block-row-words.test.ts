/**
 * #763: a saved row on Block refuses more than the step it is named after, so Settings says so. The words are read
 * from the Swift source (every platform), and what they claim is checked against the gate's own verdict.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { helperSourceDir } from '../../src/helper/install.js';
import { compileLists, evaluate } from '../../src/safety/policy.js';
import { REMEMBERABLE_RULES, rememberedVerdict, type RememberedChoice } from '../../src/safety/remembered.js';
import type { ActionRequest } from '../../src/types.js';
import { button, el, req, safetyCfg, state } from '../safety/fixtures.js';

const HOST = 'gemini.google.com';
const PAGE = `https://${HOST}/app/1`;
const lists = compileLists(safetyCfg());
const list = readFileSync(join(helperSourceDir(), 'RememberedList.swift'), 'utf8');

const click = (name: string, over: Parameters<typeof button>[1] = {}): ActionRequest =>
  req({ kind: 'click', pageUrl: PAGE, element: button(name, { frameUrl: PAGE, ...over }) });
const press = (key: string, field: Parameters<typeof el>[0]): ActionRequest =>
  req({ kind: 'press', tool: 'press_key', key, focus: 'element', pageUrl: PAGE, element: el({ isEditable: true, frameUrl: PAGE, ...field }) });
const verdict = (r: ActionRequest, rule: string, choice: RememberedChoice) =>
  rememberedVerdict(r, evaluate(r, state()), [{ host: HOST, rule, choice, since: '2026-12-11' }], lists, []);

describe('#763: a Block row in Settings says what else it stops', () => {
  it('every rule that can be saved has a fixed line for Block', () => {
    const block = list.match(/let REMEMBERED_BLOCK_ALSO: \[String: String\] = \[\n([\s\S]*?)\n\]/)?.[1] ?? '';
    const words = Object.fromEntries([...block.matchAll(/^ {2}"([a-z-]+)": "([^"]+)",$/gm)].map((m) => [m[1], m[2]]));
    expect(words).toEqual({
      'high-risk-key': 'Block also stops a click on Send, Command Enter, and Enter in text fields except search boxes. Stephen may still type here, and may ask first.',
      'high-risk-click': 'Block also stops Enter in message boxes, Command Enter, and other risky buttons like Submit, Post or Delete. Stephen may still type here, and may ask first.',
    });
    expect(Object.keys(words).sort()).toEqual([...REMEMBERABLE_RULES].sort());
  });

  it('only a Block row gets the line, on screen and for VoiceOver', () => {
    const shown = list.match(/func rememberedShown\([\s\S]*?\n\}/)?.[0] ?? '';
    expect(shown).toContain('let also = r.choice == "block" ? REMEMBERED_BLOCK_ALSO[r.rule].map { ". " + $0 } ?? "" : ""');
    expect(shown).toContain('detail: detail + also, label: "\\(words), on \\(r.host)" + also)');
  });

  it.each(['Send message', 'Submit', 'Post', 'Delete'])('the click row on Block refuses "%s"', (name) => {
    expect(verdict(click(name), 'high-risk-click', 'block')).toBe('block');
  });

  it('the click row on Block refuses a form submit with no risky word, and leaves a harmless button alone', () => {
    expect(verdict(click('Go', { isSubmit: true, inForm: true }), 'high-risk-click', 'block')).toBe('block');
    expect(evaluate(click('Show details'), state()).rules).not.toContain('high-risk-click');
  });

  it('the click row on Allow covers none of the other risky buttons, so it does not get the line', () => {
    for (const name of ['Submit', 'Post', 'Delete']) expect(verdict(click(name), 'high-risk-click', 'allow'), name).toBe('ask');
  });

  it.each([true, false])('the Enter row on Block refuses Enter in a text field (in a form: %s) and Command Enter', (inForm) => {
    expect(verdict(press('Enter', { tag: 'input', inputType: 'text', ariaLabel: 'Name', inForm }), 'high-risk-key', 'block')).toBe('block');
    expect(verdict(press('Meta+Enter', { tag: 'div', role: 'textbox', inputType: null, ariaLabel: 'Message', inForm }), 'high-risk-key', 'block')).toBe('block');
  });

  it('the Enter row on Block does not stop Enter in a search box in a form: it is pressed without asking', () => {
    const search = press('Enter', { tag: 'input', inputType: 'search', ariaLabel: 'Search', inForm: true });
    expect(evaluate(search, state())).toMatchObject({ verdict: 'allow', rules: [] });
    expect(verdict(search, 'high-risk-key', 'block')).not.toBe('block');
  });

  it('Enter on a focused Submit button belongs to the click row: the Enter row on Block still asks', () => {
    const submit = req({ ...click('Submit', { isSubmit: true, inForm: true }), kind: 'press', tool: 'press_key', key: 'Enter', focus: 'element' });
    expect(evaluate(submit, state()).rules).toEqual(['high-risk-click']);
    expect(verdict(submit, 'high-risk-key', 'block')).toBe('ask');
    expect(verdict(submit, 'high-risk-click', 'block')).toBe('block');
  });

  it('#769: each send row on Block stops the other way to send too, and the rest still asks', () => {
    const message = { tag: 'div', role: 'textbox', inputType: null, ariaLabel: 'Message' };
    const rename = { tag: 'input', inputType: 'text', ariaLabel: 'Name' };
    expect(verdict(click('Send message'), 'high-risk-key', 'block')).toBe('block');
    for (const name of ['Submit', 'Post', 'Delete', 'Send and delete']) expect(verdict(click(name), 'high-risk-key', 'block'), name).toBe('ask');
    expect(verdict(press('Enter', message), 'high-risk-click', 'block')).toBe('block');
    for (const field of [message, rename]) expect(verdict(press('Meta+Enter', field), 'high-risk-click', 'block')).toBe('block');
    expect(verdict(press('Enter', rename), 'high-risk-click', 'block')).toBe('ask');
  });

  it('a step in a frame from another site has no row, so it still asks', () => {
    const frameUrl = 'https://widget.example.com/f';
    expect(verdict(click('Submit', { frameUrl }), 'high-risk-click', 'block')).toBe('ask');
    expect(verdict(press('Enter', { tag: 'input', inputType: 'text', ariaLabel: 'Name', frameUrl }), 'high-risk-key', 'block')).toBe('ask');
  });
});
