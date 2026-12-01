/**
 * The click-reliability eval (src/eval/clicks.ts) through the real tool pipeline, and the P1 fixes it measures:
 * settle before clicking, re-find once on STALE_REF for clicks the gate allows without asking, verify after.
 */
import type { Browser } from 'puppeteer-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CLICK_CASES, formatClickReport, formatStepTimings, launchClickBrowser, runClickEval, type ClickCase } from '../../src/eval/clicks.js';
import { chromiumArgs, chromiumPath } from '../helpers/chromium.js';

// One Chrome for the whole file, not a cold start per test (#475: one of four starts hung 30 s on the macOS runner).
// dumpio: Chrome's own output goes to the log, so a start that hangs again shows what Chrome was doing.
let browser: Browser;
beforeAll(async () => {
  browser = await launchClickBrowser(await chromiumPath(), chromiumArgs(), { dumpio: true });
});
afterAll(async () => {
  await browser?.close();
});

const run = (cases: readonly ClickCase[], runs = 1) => runClickEval({ runs, cases, browser });

describe('stephen eval-clicks', () => {
  it('every case passes (settle, re-find, focus) and the log folds refs', async () => {
    const reports = await run(CLICK_CASES, 2);
    expect(reports.map((r) => r.id)).toEqual(CLICK_CASES.map((k) => k.id));
    for (const r of reports) expect(r.failures, `${r.id}: ${JSON.stringify(r.failures)}`).toEqual([]);
    const text = formatClickReport(reports);
    expect(text).toMatch(/^case +pass +what/);
    expect(text).not.toMatch(/\b[cz]\d+:e\d+\b/);
    // P6: every click and its page waits are timed.
    const steps = formatStepTimings(reports);
    for (const k of ['tool.click', 'tool.find', 'tool.tab_open', 'click.settle', 'click.press', 'click.verify', 'page.navigate', 'case stale-ref']) expect(steps).toContain(k);
  }, 180_000);

  it('never re-finds a gated click (Send) or an ambiguous one: STALE_REF, nothing clicked', async () => {
    const seen: string[] = [];
    const said: string[] = [];
    const staleClick = (id: string, label: string): ClickCase => ({
      id,
      cause: 'stale ref',
      what: id,
      run: async (a) => {
        const tab = await a.open(id);
        // A find that lands after the page's own re-render gets a fresh ref (the flake seen under load): pin that order.
        await a.sleep(400);
        const ref = (await a.find(tab, label)).find((m) => m.role === 'button')!.ref;
        await a.ready(tab);
        const r = await a.click(tab, ref);
        said.push(`${id}: ${r.text}`);
        seen.push(`${id}:${r.ok}:${/STALE_REF|no longer|disappeared|stale/i.test(r.text)}:${await a.result(tab)}`);
      },
    });
    await run([staleClick('stale-send', 'Send'), staleClick('stale-twins', 'Open')]);
    expect(seen, said.join(' | ')).toEqual(['stale-send:false:true:', 'stale-twins:false:true:']);
  }, 60_000);

  it('re-checks identity after the settle wait: renamed while covered gives STALE_REF, nothing clicked (R9-3)', async () => {
    let seen = '';
    let said = '';
    await run([
      {
        id: 'swap-during-settle',
        cause: 'other',
        what: 'renamed during settle',
        run: async (a) => {
          const tab = await a.open('swap-during-settle');
          // A late find must still see "Save draft": the rename starts on ready(), after the find.
          await a.sleep(400);
          const ref = (await a.find(tab, 'Save draft')).find((m) => m.role === 'button')!.ref;
          await a.ready(tab);
          // ponytail: the click must reach the gate within 300 ms of ready(), or the gate declines the new name first (still safe); a settle-start hook would remove that race.
          const r = await a.click(tab, ref);
          await a.sleep(300);
          said = r.text;
          seen = `${r.ok}:${/STALE_REF|no longer/i.test(r.text)}:${await a.result(tab)}`;
        },
      },
    ]);
    expect(seen, said).toBe('false:true:');
  }, 60_000);

  it('says so when a click changed nothing on the page', async () => {
    let text = '';
    await run([
      {
        id: 'still-loading',
        cause: 'other',
        what: 'dead button',
        run: async (a) => {
          const tab = await a.open('cookie-banner');
          const h1 = (await a.find(tab, 'News')).find((m) => m.role === 'heading');
          // A heading has no handler: clicking it changes nothing.
          text = h1 ? (await a.click(tab, h1.ref)).text : 'no heading';
        },
      },
    ]);
    expect(text).toMatch(/no change/i);
  }, 60_000);
});
