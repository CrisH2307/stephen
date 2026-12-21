import { describe, expect, it } from 'vitest';
import { isStopControl } from '../../src/safety/classify.js';
import { buildPrompt } from '../../src/safety/confirm.js';
import { compileLists, evaluate } from '../../src/safety/policy.js';
import { canRemember, REMEMBERABLE_RULES } from '../../src/safety/remembered.js';
import { button, el, req, safetyCfg, state } from './fixtures.js';

// #768: on the owner's Mac run of 2026-12-18 Stephen clicked Gemini's "Stop response" one second after Enter sent the
// message, with no card. The Stop control of an AI chat now asks first.

const CHAT = (host: string) => `https://${host}/app`;
const stopOn = (host: string, name: string, over = {}) =>
  req({ pageUrl: CHAT(host), element: button(name, { ref: 'c1:e7', frameUrl: CHAT(host), ...over }), intent: 'Click Send to send hello' });

describe('stop-reply', () => {
  it.each([
    ['gemini.google.com', 'Stop response'],
    ['claude.ai', 'Stop response'],
    ['chatgpt.com', 'Stop streaming'],
    ['chat.openai.com', 'Stop generating'],
  ])('a click on %s "%s" asks, whatever the intent says', (host, name) => {
    const d = evaluate(stopOn(host, name), state());
    expect(d.verdict).toBe('confirm');
    expect(d.rules).toEqual(['stop-reply']);
    expect(d.risk).toBe('high');
    expect(d.reason).toContain('c1:e7');
    expect(d.reason).not.toContain(name);
  });

  it.each([
    ['ariaLabel', { name: '', ariaLabel: 'Stop response' }],
    ['text', { name: '', text: 'Stop' }],
  ])('the label can come from %s', (_f, over) => {
    expect(evaluate(stopOn('gemini.google.com', '', over), state()).rules).toEqual(['stop-reply']);
  });

  it.each(['stop', 'arrêter', 'detener', 'parar', 'interrompi', '停止'])('stop word "%s" at the start counts', (w) => {
    expect(isStopControl(button(`${w} x`))).toBe(true);
    expect(isStopControl(button(w))).toBe(true);
  });

  it('"Stop sharing" asks too: it is a stop control on the chat host, and asking is the only cost', () => {
    expect(evaluate(stopOn('gemini.google.com', 'Stop sharing'), state()).rules).toEqual(['stop-reply']);
  });

  it.each(['Stopwatch', 'Send, or stop later', 'Nonstop', 'Send message', 'Stopp'])('"%s" is not a stop control', (name) => {
    expect(isStopControl(button(name))).toBe(false);
  });

  it('a text field whose text starts with "stop" never counts', () => {
    const box = el({ role: 'textbox', name: 'stop the answer', text: 'stop', tag: 'div', inputType: null, isEditable: true });
    expect(isStopControl(box)).toBe(false);
    expect(evaluate(req({ pageUrl: CHAT('gemini.google.com'), element: { ...box, frameUrl: CHAT('gemini.google.com') } }), state()).rules).not.toContain(
      'stop-reply',
    );
  });

  it('a link never counts: it opens a page and cannot cut a reply', () => {
    const link = button('Stop words in search', { role: 'link', tag: 'a', href: 'https://gemini.google.com/faq' });
    expect(isStopControl(link)).toBe(false);
    expect(isStopControl(button('Stop words in search', { role: 'link', tag: 'a' }))).toBe(false);
  });

  it('a Stop control on a site that is not an AI chat does not ask', () => {
    const d = evaluate(req({ element: button('Stop', { ref: 'z1:e3' }) }), state());
    expect(d).toEqual({ verdict: 'allow', risk: 'medium', rules: [], reason: 'No safety rule applies.' });
  });

  it('a Stop control in a frame of another host does not count, the button is judged by its own frame', () => {
    const r = req({ pageUrl: CHAT('gemini.google.com'), element: button('Stop', { frameUrl: 'https://example.com/canvas' }) });
    expect(evaluate(r, state()).rules).not.toContain('stop-reply');
  });

  it('Enter on a focused Stop control asks', () => {
    const r = { ...stopOn('gemini.google.com', 'Stop response'), kind: 'press' as const, tool: 'press_key', key: 'Enter', focus: 'element' as const };
    const d = evaluate(r, state());
    expect(d.rules).toContain('stop-reply');
    expect(d.reason).toMatch(/^Pressing Enter on/);
  });

  it('the Send click still fires only high-risk-click', () => {
    expect(evaluate(stopOn('gemini.google.com', 'Send message'), state()).rules).toEqual(['high-risk-click']);
  });

  it('is never remembered: no Always allow, no saved row covers it', () => {
    expect(REMEMBERABLE_RULES.has('stop-reply')).toBe(false);
    const r = stopOn('gemini.google.com', 'Stop response');
    expect(canRemember(r, 'stop-reply', compileLists(safetyCfg()), [])).toBe(false);
  });

  it('the card says in plain words that Stephen wants to press Stop and that it cuts the answer off', () => {
    const r = stopOn('gemini.google.com', 'Stop response');
    const p = buildPrompt(r, evaluate(r, state()));
    expect(p.title).toBe("gemini.google.com: Stephen wants to press the Stop button, which cuts the AI's answer off");
    expect(p.body).toContain("Why you are asked: Pressing button c1:e7 stops the AI's answer and cuts it off.");
  });
});
