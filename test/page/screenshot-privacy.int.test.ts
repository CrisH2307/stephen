/**
 * #732: a screenshot never shows what the text tools hide. Requirements (Cris, 2026-12-13):
 *  1. a payment frame is hidden whole while the picture is taken, not only its filled fields;
 *  2. if any part cannot be hidden, in the page or in any frame, the screenshot is refused;
 *  3. both hold for the viewport, the full page and one element;
 *  4. when the whole page is a payment site, every field is hidden, filled or not (Cris, 2026-12-14).
 * Payment frames come from pay.localhost (loopback in Chrome), added to the payment list for this file only.
 */
import type { Page } from 'puppeteer-core';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { isHubError } from '../../src/errors.js';
import { pageEngine as pe, screenshotNote } from '../../src/page/index.js';
import { isPaymentFrame } from '../../src/safety/classify.js';
import { PROTOCOLS } from '../helpers/chromium.js';
import { closeEnv, refIn, setupEnv, type Env } from './helpers.js';

const fault = vi.hoisted(() => ({
  veilFailsInChildFrames: false,
  // Frames at this address never answer veil(true), like a dead ad frame.
  silentAt: null as string | null,
  // While the frame at this address hides its fields, the iframe #extra leaves the page.
  detachDuring: null as string | null,
  noOwner: false,
  // The frame at this address leaves the page while its iframe is looked up, and the lookup takes over 5 s.
  slowGoneAt: null as string | null,
  // veil(true) in the frame at this address takes 1.5 s.
  slowVeilAt: null as string | null,
  // Two screenshots at once: the second veil(true) in the main frame answers only after the main frame was shown again.
  holdSecondMainVeil: false,
  mainVeils: 0,
  mainUnveils: 0,
  // A busy child frame: its first veil(true) lands 7 s late, and the next one waits behind it as in the real frame.
  lateChildVeil: false,
  childVeils: 0,
  childUnveils: 0,
  late: null as Promise<unknown> | null,
  // The main frame shows its fields again only 7 s after the screenshot asked it to.
  lateMainUnveil: false,
}));

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function until(ok: () => boolean, ms: number): Promise<void> {
  for (const end = Date.now() + ms; !ok() && Date.now() < end; ) await sleep(10);
}

vi.mock('../../src/lib/secret-fields.js', async (orig) => {
  const m = await orig<typeof import('../../src/lib/secret-fields.js')>();
  return { ...m, PAYMENT_FRAME_DOMAINS: [...m.PAYMENT_FRAME_DOMAINS, 'pay.localhost'] };
});

vi.mock('../../src/page/frames.js', async (orig) => {
  const m = await orig<typeof import('../../src/page/frames.js')>();
  const rt = (async (frame, method, arg) => {
    const real = () => m.rt(frame, method, arg);
    if (method !== 'veil') return real();
    const child = !!frame.parentFrame();
    if (fault.veilFailsInChildFrames && arg === true && child) throw new Error('veil failed in a child frame');
    if (fault.detachDuring && arg === true && frame.url() === fault.detachDuring) {
      const page = frame.page();
      await page.evaluate(() => document.getElementById('extra')!.remove());
      await until(() => !page.frames().some((f) => f.url().includes('extra=1')), 5000);
    }
    if (fault.slowVeilAt && arg === true && frame.url() === fault.slowVeilAt) {
      await sleep(1500);
      return real();
    }
    if (fault.silentAt && arg === true && frame.url().startsWith(fault.silentAt)) return new Promise<never>(() => undefined);
    if (fault.lateMainUnveil && !child && arg === false) {
      fault.lateMainUnveil = false;
      return (fault.late = sleep(7000).then(real));
    }
    if (fault.holdSecondMainVeil && !child) {
      if (arg === false) return real().finally(() => fault.mainUnveils++);
      if (++fault.mainVeils === 2) {
        const seen = fault.mainUnveils;
        const v = await real();
        await until(() => fault.mainUnveils > seen, 2000);
        return v;
      }
    }
    if (fault.lateChildVeil && child) {
      if (arg === false) return real().finally(() => fault.childUnveils++);
      if (++fault.childVeils === 1) return (fault.late = sleep(7000).then(real));
      if (fault.childVeils === 2) {
        await fault.late;
        const seen = fault.childUnveils;
        const v = await real();
        await until(() => fault.childUnveils > seen, 3000);
        return v;
      }
    }
    return real();
  }) as typeof m.rt;
  const ownerOf = (async (frame, refresh) => {
    if (fault.noOwner && refresh) return null;
    if (fault.slowGoneAt && refresh && frame.url() === fault.slowGoneAt) {
      await frame.page().evaluate(() => document.getElementById('extra')!.remove());
      await sleep(5300);
    }
    return m.ownerOf(frame, refresh);
  }) as typeof m.ownerOf;
  return { ...m, rt, ownerOf };
});

type Kind = 'viewport' | 'page' | 'element';
const KINDS: Kind[] = ['viewport', 'page', 'element'];

async function err(p: Promise<unknown>): Promise<{ code: string; message: string }> {
  try {
    await p;
  } catch (e) {
    return isHubError(e) ? { code: e.code, message: e.message } : { code: 'non-hub', message: String(e) };
  }
  return { code: 'no error', message: '' };
}

async function shoot(page: Page, kind: Kind): Promise<Uint8Array> {
  if (kind === 'element') {
    const text = (await pe.snapshot(page, 'z1', { filter: 'all', maxChars: 20000 })).text;
    return pe.screenshot(page, { ref: refIn(text, /region "Checkout box"/), scale: 1 });
  }
  return pe.screenshot(page, { ...(kind === 'page' ? { fullPage: true } : {}), scale: 1 });
}

/** The same picture with the frame hidden by the test itself: what a fully hidden frame must look like. */
async function shootFrameHiddenByHand(page: Page, kind: Kind): Promise<Uint8Array> {
  await within(page.evaluate(() => (document.getElementById('pay') as HTMLElement).style.setProperty('visibility', 'hidden')), 10_000, 'hiding the frame by hand');
  try {
    return await within(shoot(page, kind), 40_000, 'screenshot with the frame hidden by hand');
  } finally {
    await within(page.evaluate(() => (document.getElementById('pay') as HTMLElement).style.removeProperty('visibility')), 10_000, 'showing the frame again');
  }
}

/** A test step that never settles fails with its name instead of hanging the whole test (seen on macOS over BiDi). */
function within<T>(p: Promise<T>, ms: number, step: string): Promise<T> {
  let t: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    t = setTimeout(() => reject(new Error(`${step} did not finish in ${ms} ms`)), ms);
  });
  return Promise.race([p, late]).finally(() => clearTimeout(t));
}

const same = (a: Uint8Array, b: Uint8Array): boolean => Buffer.from(a).equals(Buffer.from(b));

const frameStyle = (page: Page): Promise<string> =>
  page.evaluate(() => (document.getElementById('pay') as HTMLElement).style.getPropertyValue('visibility'));

describe.each(PROTOCOLS)('#732 screenshots and payment frames over %s', (protocol) => {
  let env: Env;
  let payOrigin: string;
  beforeAll(async () => {
    env = await setupEnv(protocol);
    payOrigin = env.fx.a.replace('127.0.0.1', 'pay.localhost');
  });
  afterAll(async () => {
    await closeEnv(env);
  });

  /** shot-host.html with its iframe loaded from src; waits until the frame at want has run its script. */
  async function hostWithFrame(src: string, want: string): Promise<Page> {
    const page = await env.open(`shot-host.html?src=${encodeURIComponent(src)}`);
    const deadline = Date.now() + 15_000;
    for (;;) {
      const said = await within(
        page.evaluate((w) => (window as unknown as { readyFrames: string[] }).readyFrames.some((u) => u.startsWith(w)), want),
        2000,
        'asking the host page',
      ).catch(() => false);
      const seen = page.frames().some((f) => !f.detached && f.url().startsWith(want));
      if (said && seen) return framePainted(page, deadline);
      if (Date.now() > deadline) throw new Error(`frame ${want} did not load (frame said ready: ${said}, browser lists it: ${seen})`);
      await new Promise((r) => setTimeout(r, 50));
    }
  }

  /**
   * A frame's script runs before its first paint, and a frame from another site is painted into the page later still.
   * A blank frame looks the same as a hidden one, so every picture compare waits until the frame shows in the page.
   */
  async function framePainted(page: Page, deadline: number): Promise<Page> {
    const box = (await page.$('#box'))!;
    const pic = () => within(box.screenshot(), 10_000, 'a picture of the frame');
    for (;;) {
      const shown = await pic();
      await page.evaluate(() => (document.getElementById('pay') as HTMLElement).style.setProperty('visibility', 'hidden'));
      const hidden = await pic();
      await page.evaluate(() => (document.getElementById('pay') as HTMLElement).style.removeProperty('visibility'));
      const painted = !same(shown, hidden);
      if (painted && same(shown, await pic())) return page;
      if (Date.now() > deadline) {
        throw new Error(painted ? 'the frame did not look the same after it was shown again' : 'the frame never showed in the page');
      }
    }
  }

  it('the test payment site counts as a payment frame', () => {
    expect(isPaymentFrame(`${payOrigin}/shot-pay-frame.html`)).toBe(true);
    expect(isPaymentFrame(`${env.fx.b}/shot-plain-frame.html`)).toBe(false);
  });

  it.each(KINDS)('hides the whole payment frame when its address is the payment site (%s)', async (kind) => {
    const pay = `${payOrigin}/shot-pay-frame.html`;
    const page = await hostWithFrame(pay, pay);
    const shot = await shoot(page, kind);
    expect(same(shot, await shootFrameHiddenByHand(page, kind))).toBe(true);
    expect(screenshotNote(shot)).toMatch(/hidden in this screenshot/);
    expect(await frameStyle(page)).toBe('');
    await within(page.close(), 10_000, 'closing the page');
  }, 90_000);

  it.each(KINDS)('hides the whole payment frame after it moved to the payment site from another address (%s)', async (kind) => {
    const pay = `${payOrigin}/shot-pay-frame.html`;
    const page = await hostWithFrame(`${env.fx.a}/shot-redirect.html?to=${encodeURIComponent(pay)}`, pay);
    // The iframe's own src still names the first address, so only the frame's real address shows it is a payment frame.
    const src = await page.evaluate(() => (document.getElementById('pay') as HTMLIFrameElement).src);
    expect(isPaymentFrame(src)).toBe(false);
    const shot = await shoot(page, kind);
    expect(same(shot, await shootFrameHiddenByHand(page, kind))).toBe(true);
    expect(screenshotNote(shot)).toMatch(/hidden in this screenshot/);
    expect(await frameStyle(page)).toBe('');
    await within(page.close(), 10_000, 'closing the page');
  }, 90_000);

  it.each(KINDS)('still shows a normal frame with nothing secret in it (%s)', async (kind) => {
    const plain = `${env.fx.b}/shot-plain-frame.html`;
    const page = await hostWithFrame(plain, plain);
    const shot = await shoot(page, kind);
    expect(same(shot, await shootFrameHiddenByHand(page, kind))).toBe(false);
    expect(screenshotNote(shot)).toBeNull();
    await within(page.close(), 10_000, 'closing the page');
  }, 90_000);

  it.each(['viewport', 'page'] as const)('hides every field, filled or empty, when the whole page is a payment site (%s)', async (kind) => {
    const page = await env.browser.newPage();
    await page.goto(`${payOrigin}/shot-pay-frame.html`, { waitUntil: 'load' });
    await page.waitForFunction(() => (window as unknown as { ready?: boolean }).ready === true);
    const shot = await shoot(page, kind);
    const fields = (on: boolean) =>
      page.evaluate((hide) => {
        for (const el of Array.from(document.querySelectorAll('input, textarea, select')) as HTMLElement[]) {
          if (hide) el.style.setProperty('visibility', 'hidden');
          else el.style.removeProperty('visibility');
        }
      }, on);
    await fields(true);
    let byHand: Uint8Array;
    try {
      byHand = await shoot(page, kind);
    } finally {
      await fields(false);
    }
    expect(same(shot, byHand)).toBe(true);
    expect(screenshotNote(shot)).toBe('2 secret fields or payment forms were hidden in this screenshot.');
    expect(await page.evaluate(() => (document.getElementById('name') as HTMLElement).style.getPropertyValue('visibility'))).toBe('');
    await within(page.close(), 10_000, 'closing the page');
  }, 90_000);

  it.each(KINDS)('refuses the screenshot when a frame does not answer and its iframe cannot be found, and puts the page back (%s)', async (kind) => {
    const plain = `${env.fx.b}/shot-plain-frame.html`;
    const page = await hostWithFrame(plain, plain);
    await page.evaluate(() => {
      const promo = document.getElementById('promo') as HTMLInputElement;
      promo.setAttribute('autocomplete', 'cc-number');
      promo.value = '4242424242424242';
    });
    Object.assign(fault, { veilFailsInChildFrames: true, noOwner: true });
    let e: { code: string; message: string };
    try {
      e = await err(shoot(page, kind));
    } finally {
      Object.assign(fault, { veilFailsInChildFrames: false, noOwner: false });
    }
    expect(e.code).toBe('DENIED');
    expect(e.message).toMatch(/hid/i);
    expect(await page.evaluate(() => (document.getElementById('promo') as HTMLElement).style.getPropertyValue('visibility'))).toBe('');
    await within(page.close(), 10_000, 'closing the page');
  }, 90_000);

  it.each(KINDS)('hides a frame that does not answer whole, and the next screenshot too (%s)', async (kind) => {
    const plain = `${env.fx.b}/shot-plain-frame.html`;
    const page = await hostWithFrame(plain, plain);
    fault.silentAt = plain;
    let shots: Uint8Array[];
    try {
      shots = [await within(shoot(page, kind), 40_000, 'the first screenshot'), await within(shoot(page, kind), 40_000, 'the second screenshot')];
    } finally {
      fault.silentAt = null;
    }
    const byHand = await shootFrameHiddenByHand(page, kind);
    expect(same(shots[0]!, byHand)).toBe(true);
    expect(same(shots[1]!, byHand)).toBe(true);
    expect(await frameStyle(page)).toBe('');
    await within(page.close(), 10_000, 'closing the page');
  }, 90_000);

  it('refuses when hiding a payment frame that left the page takes too long, and puts the page back', async () => {
    const page = await hostWithSecret();
    const pay = `${payOrigin}/shot-pay-frame.html?extra=1`;
    const last = `${env.fx.b}/shot-plain-frame.html?last=1`;
    await page.evaluate(
      (a, b) => {
        for (const [id, src] of [['extra', a], ['last', b]] as const) {
          const f = document.createElement('iframe');
          f.id = id;
          f.src = src;
          document.body.appendChild(f);
        }
      },
      pay,
      last,
    );
    await until(() => page.frames().some((f) => f.url() === pay) && page.frames().some((f) => f.url() === last), 10_000);
    Object.assign(fault, { slowGoneAt: pay, slowVeilAt: last });
    let e: { code: string; message: string };
    try {
      e = await err(within(shoot(page, 'viewport'), 40_000, 'the screenshot'));
    } finally {
      Object.assign(fault, { slowGoneAt: null, slowVeilAt: null });
    }
    expect(e.code).toBe('DENIED');
    await sleep(1500);
    expect(await promoStyle(page)).toBe('');
    await within(page.close(), 10_000, 'closing the page');
  }, 90_000);

  it('takes the screenshot when a frame leaves the page before its turn', async () => {
    const page = await hostWithSecret();
    const plain = `${env.fx.b}/shot-plain-frame.html`;
    const extra = `${plain}?extra=1`;
    await page.evaluate((src) => {
      const f = document.createElement('iframe');
      f.id = 'extra';
      f.src = src;
      document.body.appendChild(f);
    }, extra);
    await until(() => page.frames().some((f) => f.url() === extra), 10_000);
    expect(page.frames().map((f) => f.url())).toEqual([page.url(), plain, extra]);
    fault.detachDuring = plain;
    let shot: Uint8Array;
    try {
      shot = await within(shoot(page, 'viewport'), 40_000, 'the screenshot');
    } finally {
      fault.detachDuring = null;
    }
    expect(screenshotNote(shot)).toBe('1 secret field or payment form was hidden in this screenshot.');
    expect(await promoStyle(page)).toBe('');
    await within(page.close(), 10_000, 'closing the page');
  }, 90_000);

  it.each(KINDS)('takes the screenshot when a frame inside a payment frame does not answer (%s)', async (kind) => {
    const plain = `${env.fx.b}/shot-plain-frame.html`;
    const page = await hostWithFrame(`${payOrigin}/shot-pay-nest.html?inner=${encodeURIComponent(plain)}`, plain);
    fault.silentAt = plain;
    let shot: Uint8Array;
    try {
      shot = await within(shoot(page, kind), 40_000, 'the screenshot');
    } finally {
      fault.silentAt = null;
    }
    expect(same(shot, await shootFrameHiddenByHand(page, kind))).toBe(true);
    expect(screenshotNote(shot)).toBe('1 secret field or payment form was hidden in this screenshot.');
    expect(await frameStyle(page)).toBe('');
    await within(page.close(), 10_000, 'closing the page');
  }, 90_000);

  it.each(KINDS)('refuses the screenshot when the iframe of a payment frame cannot be found (%s)', async (kind) => {
    const pay = `${payOrigin}/shot-pay-frame.html`;
    const page = await hostWithFrame(pay, pay);
    fault.noOwner = true;
    let e: { code: string; message: string };
    try {
      e = await err(shoot(page, kind));
    } finally {
      fault.noOwner = false;
    }
    expect(e.code).toBe('DENIED');
    expect(e.message).toMatch(/hid/i);
    expect(await frameStyle(page)).toBe('');
    await within(page.close(), 10_000, 'closing the page');
  }, 90_000);

  /** shot-host.html with a filled card number field in the main page. */
  async function hostWithSecret(): Promise<Page> {
    const plain = `${env.fx.b}/shot-plain-frame.html`;
    const page = await hostWithFrame(plain, plain);
    await page.evaluate(() => {
      const promo = document.getElementById('promo') as HTMLInputElement;
      promo.setAttribute('autocomplete', 'cc-number');
      promo.value = '4242424242424242';
    });
    return page;
  }

  const promoStyle = (page: Page): Promise<string> =>
    page.evaluate(() => (document.getElementById('promo') as HTMLElement).style.getPropertyValue('visibility'));

  it('two screenshots of one page at the same time both hide the secret field', async () => {
    const page = await hostWithSecret();
    await page.evaluate(() => (document.getElementById('promo') as HTMLElement).style.setProperty('visibility', 'hidden'));
    const byHand = await within(shoot(page, 'viewport'), 40_000, 'screenshot with the field hidden by hand');
    await page.evaluate(() => (document.getElementById('promo') as HTMLElement).style.removeProperty('visibility'));
    Object.assign(fault, { holdSecondMainVeil: true, mainVeils: 0, mainUnveils: 0 });
    let shots: Uint8Array[];
    try {
      shots = await within(Promise.all([shoot(page, 'viewport'), shoot(page, 'viewport')]), 60_000, 'two screenshots at once');
    } finally {
      fault.holdSecondMainVeil = false;
    }
    expect(same(shots[0]!, byHand)).toBe(true);
    expect(same(shots[1]!, byHand)).toBe(true);
    expect(await promoStyle(page)).toBe('');
    await within(page.close(), 10_000, 'closing the page');
  }, 120_000);

  it('a frame whose late undo lands during the next screenshot never shows its secret field', async () => {
    const plain = `${env.fx.b}/shot-plain-frame.html`;
    const page = await hostWithFrame(plain, plain);
    const frame = page.frames().find((f) => f.url().startsWith(plain))!;
    await frame.evaluate(() => (document.getElementById('city') as HTMLElement).setAttribute('autocomplete', 'cc-number'));
    const cityStyle = () => frame.evaluate(() => (document.getElementById('city') as HTMLElement).style.getPropertyValue('visibility'));
    Object.assign(fault, { lateChildVeil: true, childVeils: 0, childUnveils: 0, late: null });
    let shots: Uint8Array[];
    try {
      shots = [await within(shoot(page, 'viewport'), 40_000, 'the first screenshot'), await within(shoot(page, 'viewport'), 40_000, 'the second screenshot')];
      await within(fault.late!, 10_000, 'the late veil');
      await until(() => fault.childUnveils > 0, 5000);
    } finally {
      fault.lateChildVeil = false;
    }
    expect(await cityStyle()).toBe('');
    const frameByHand = await shootFrameHiddenByHand(page, 'viewport');
    expect(same(shots[0]!, frameByHand)).toBe(true);
    expect(same(shots[1]!, frameByHand)).toBe(true);
    await frame.evaluate(() => (document.getElementById('city') as HTMLElement).style.setProperty('visibility', 'hidden'));
    const cityByHand = await within(shoot(page, 'viewport'), 40_000, 'screenshot with the field hidden by hand');
    await frame.evaluate(() => (document.getElementById('city') as HTMLElement).style.removeProperty('visibility'));
    expect(same(await shoot(page, 'viewport'), cityByHand)).toBe(true);
    expect(await cityStyle()).toBe('');
    expect(await frameStyle(page)).toBe('');
    await within(page.close(), 10_000, 'closing the page');
  }, 120_000);

  it('refuses the next screenshot while a late call to show the fields again is still out', async () => {
    const page = await hostWithSecret();
    Object.assign(fault, { lateMainUnveil: true, late: null });
    try {
      await within(shoot(page, 'viewport'), 40_000, 'the first screenshot');
      const e = await err(shoot(page, 'viewport'));
      expect(e.code).toBe('DENIED');
      await within(fault.late!, 10_000, 'the late call');
    } finally {
      fault.lateMainUnveil = false;
    }
    await sleep(50);
    expect(await promoStyle(page)).toBe('');
    expect(screenshotNote(await shoot(page, 'viewport'))).toMatch(/hidden in this screenshot/);
    await within(page.close(), 10_000, 'closing the page');
  }, 120_000);
});
