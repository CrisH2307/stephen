/**
 * Issue 731, more cases: a select whose value is hidden must not show which option is chosen, in the
 * snapshot, the form summary, describe or read_text. Every test runs over CDP (Chrome) and WebDriver
 * BiDi (Zen's path).
 */
import type { Page } from 'puppeteer-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pageEngine as pe } from '../../src/page/index.js';
import { rtx } from '../../src/page/frames.js';
import { PROTOCOLS } from '../helpers/chromium.js';
import { closeEnv, refIn, setupEnv, type Env } from './helpers.js';

const TAB = 'z1';

async function snap(page: Page): Promise<string> {
  return (await pe.snapshot(page, TAB, { filter: 'interactive', maxChars: 20000 })).text;
}

/** The lines of one select: its own line and the option lines under it. */
function block(text: string, name: string): string {
  const lines = text.split('\n');
  const at = lines.findIndex((l) => l.includes(`"${name}"`));
  if (at < 0) throw new Error(`No line for ${name} in:\n${text}`);
  let end = at + 1;
  while (end < lines.length && /^\s*- option /.test(lines[end] as string)) end++;
  return lines.slice(at, end).join('\n');
}

describe.each(PROTOCOLS)('a hidden select shows no chosen option over %s (#731)', (protocol) => {
  let env: Env;
  beforeAll(async () => {
    env = await setupEnv(protocol);
  });
  afterAll(async () => {
    await closeEnv(env);
  });

  it('a hidden select with several chosen options marks none of them', async () => {
    const page = await env.open('hidden-select.html');
    const b = block(await snap(page), 'Card types');
    expect(b).toContain('value=[redacted]');
    expect(b).toContain('option "Visa"');
    expect(b).toContain('option "Amex"');
    expect(b).not.toContain('selected');
    await page.close();
  });

  it('a hidden select with grouped options lists them with none marked', async () => {
    const page = await env.open('hidden-select.html');
    const b = block(await snap(page), 'Card valid until');
    expect(b).toContain('value=[redacted]');
    expect(b).toContain('option "2027"');
    expect(b).toContain('option "2029"');
    expect(b).not.toContain('selected');
    await page.close();
  });

  it('after the select tool picks an option in a hidden select, the snapshot still marks none', async () => {
    const page = await env.open('hidden-select.html');
    const s = await snap(page);
    expect(await pe.selectOption(page, refIn(s, /"Month"/), ['11'])).toEqual(['11']);
    expect(await pe.selectOption(page, refIn(s, /"Country"/), ['United States'])).toEqual(['us']);
    const after = await snap(page);
    const month = block(after, 'Month');
    expect(month).toContain('value=[redacted]');
    expect(month).toContain('option "11"');
    expect(month).not.toContain('selected');
    const country = block(after, 'Country');
    expect(country).toContain('option "United States" selected');
    expect((country.match(/ selected/g) ?? []).length).toBe(1);
    await page.close();
  });

  it('ordinary selects still show what is chosen, one option or several', async () => {
    const page = await env.open('hidden-select.html');
    const s = await snap(page);
    const country = block(s, 'Country');
    expect(country).toContain('value="Canada"');
    expect(country).toContain('option "Canada" selected');
    expect((country.match(/ selected/g) ?? []).length).toBe(1);
    const langs = block(s, 'Languages');
    expect(langs).toContain('option "English" selected');
    expect(langs).toContain('option "French" selected');
    expect(langs).not.toContain('option "German" selected');
    await page.close();
  });

  it('in a frame where every value is hidden, no select marks an option', async () => {
    const page = await env.open('hidden-select.html');
    const r = await rtx(page.mainFrame(), 'snapshot', { filter: 'interactive', rootN: 0, redactAll: true, maxChars: 20000, timeMs: 4000 });
    const options = r.value.nodes.filter((n) => n.k === 'option');
    expect(options.map((n) => n.name)).toContain('Canada');
    expect(options.filter((n) => n.st.includes('selected'))).toEqual([]);
    await page.close();
  });

  it('in a frame where every value is hidden, the form summary hides every select', async () => {
    const page = await env.open('hidden-select.html');
    const frame = page.mainFrame();
    const r = await rtx(frame, 'snapshot', { filter: 'interactive', rootN: 0, redactAll: true, maxChars: 20000, timeMs: 4000 });
    const pay = r.value.nodes.find((n) => n.role === 'button' && n.name === 'Pay');
    const info = (await rtx(frame, 'describe', { n: pay?.n ?? 0, redactAll: true })).value;
    const summary = info?.formSummary ?? '';
    expect(summary).toContain('Month: [redacted]');
    expect(summary).toContain('Country: [redacted]');
    expect(summary).toContain('Languages: [redacted]');
    expect(summary).not.toMatch(/Canada|English|French|Visa|Amex/);
    await page.close();
  });

  it('the form summary of the Pay button hides the chosen options of hidden selects', async () => {
    const page = await env.open('hidden-select.html');
    const info = await pe.describe(page, refIn(await snap(page), /button "Pay"/));
    const summary = info.formSummary ?? '';
    expect(summary).toContain('Month: [redacted]');
    expect(summary).toContain('Card valid until: [redacted]');
    expect(summary).toContain('Card types: [redacted]');
    expect(summary).toContain('Country: Canada');
    expect(summary).toContain('Languages: English, French');
    expect(summary).not.toMatch(/\b07\b|\b2029\b|Visa|Amex/);
    await page.close();
  });

  it('describing a select gives no option text, hidden or ordinary', async () => {
    const page = await env.open('hidden-select.html');
    const s = await snap(page);
    const hidden = await pe.describe(page, refIn(s, /"Card types"/));
    expect(hidden.tag).toBe('select');
    expect(hidden.text).toBeNull();
    expect(JSON.stringify(hidden)).not.toMatch(/Visa|Amex/);
    const ordinary = await pe.describe(page, refIn(s, /"Country"/));
    expect(ordinary.tag).toBe('select');
    expect(ordinary.text).toBeNull();
    expect(JSON.stringify(ordinary)).not.toMatch(/Canada|United States/);
    await page.close();
  });

  it('read_text gives no option text, for the page or for a hidden select read alone', async () => {
    const page = await env.open('hidden-select.html');
    const whole = (await pe.readText(page, { maxChars: 20000 })).text;
    expect(whole).toContain('Checkout');
    expect(whole).not.toMatch(/\b07\b|\b2029\b|Visa|Amex/);
    const alone = (await pe.readText(page, { maxChars: 20000, scope: refIn(await snap(page), /"Card types"/) })).text;
    expect(alone).not.toMatch(/Visa|Amex|Mastercard/);
    await page.close();
  });
});
