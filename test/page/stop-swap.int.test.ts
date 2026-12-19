/**
 * #768 case b, on the real page runtime: a ref read while the button said Send still points at that same element after
 * the page turns it into Stop (a ref is looked up by element, not by name). So the label at the click decides, and the
 * gate sees Stop and asks.
 */
import type { Page } from 'puppeteer-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pageEngine as pe } from '../../src/page/index.js';
import { evaluate } from '../../src/safety/policy.js';
import { PROTOCOLS } from '../helpers/chromium.js';
import { req, state } from '../safety/fixtures.js';
import { closeEnv, refIn, setupEnv, type Env } from './helpers.js';

describe.each(PROTOCOLS)('a Send button that turns into Stop over %s', (protocol) => {
  let env: Env;
  let page: Page;
  beforeAll(async () => {
    env = await setupEnv(protocol);
    page = await env.open('stop-swap.html');
  });
  afterAll(async () => {
    await closeEnv(env);
  });

  it('the old ref now describes the Stop control, and the gate asks before a click on it', async () => {
    const snap = (await pe.snapshot(page, 'z1', { filter: 'interactive', maxChars: 40000 })).text;
    const ref = refIn(snap, /"Send message"/);
    await page.evaluate('window.sendNow()');
    const info = await pe.describe(page, ref);
    expect(info.name).toBe('Stop response');
    const d = evaluate(req({ pageUrl: 'https://gemini.google.com/app', element: { ...info, frameUrl: 'https://gemini.google.com/app' } }), state());
    expect(d.rules).toEqual(['stop-reply']);
  });
});
