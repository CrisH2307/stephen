import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pageEngine as pe } from '../../src/page/index.js';
import { rtx } from '../../src/page/frames.js';
import { PROTOCOLS } from '../helpers/chromium.js';
import { closeEnv, setupEnv, type Env } from './helpers.js';

const TAB = 'z1';

// R53: YouTube's body is 0 px high with overflow set, and every page read came back empty.
describe.each(PROTOCOLS)('page reader with a zero-height body over %s', (protocol) => {
  let env: Env;
  beforeAll(async () => {
    env = await setupEnv(protocol);
  });
  afterAll(async () => {
    await closeEnv(env);
  });

  it('reads a positioned app inside a zero-height body whose overflow goes to the viewport', async () => {
    const page = await env.open('zero-body.html');
    const f = await pe.find(page, TAB, 'pause', 10);
    expect(f.map((m) => `${m.role} ${m.name}`)).toContain('button Pause video');
    const s = await pe.snapshot(page, TAB, { filter: 'interactive', maxChars: 20000 });
    expect(s.text).toMatch(/- button "Pause video" \[ref=z1:e\d+\]/);
    expect(s.text).not.toContain('stopped early');
    const r = await pe.readText(page, { maxChars: 5000 });
    expect(r.text).toContain('Now playing a song');
    await page.close();
  });

  it('still hides a zero-height body that clips its children (html overflow hidden)', async () => {
    const page = await env.open('zero-body-clip.html');
    const f = await pe.find(page, TAB, 'INJECT', 10);
    expect([...f]).toEqual([]);
    expect(f.stoppedEarly).toBe(true); // #613: the tool says the read stopped early, not "no match"
    const s = await pe.snapshot(page, TAB, { filter: 'all', maxChars: 20000 });
    expect(s.text).not.toContain('INJECT');
    const r = await pe.readText(page, { maxChars: 5000 });
    expect(r.text).not.toContain('INJECT');
    await page.close();
  });

  it('says the page read stopped early when the whole page is judged hidden', async () => {
    const page = await env.open('zero-body-clip.html');
    const s = await pe.snapshot(page, TAB, { filter: 'interactive', maxChars: 20000 });
    expect(s.text).toContain('page read stopped early');
    expect(s.text).not.toContain('no interactive elements visible');
    const r = await pe.readText(page, { maxChars: 5000 });
    expect(r.text).toContain('page read stopped early');
    const frame = page.mainFrame();
    expect((await rtx(frame, 'find', { query: 'inject', limit: 5, timeMs: 4000 })).value.cut).toBe('root');
    const raw = await rtx(frame, 'readText', { rootN: 0, maxChars: 5000, timeMs: 4000 });
    expect('cut' in raw.value && raw.value.cut).toBe('root');
    await page.close();
  });

  it('a child frame with a hidden root is just a hidden subtree: no stopped-early note on a readable page', async () => {
    const page = await env.open('zero-body-frame.html');
    await page.waitForFunction(() => (document.querySelector('iframe') as HTMLIFrameElement | null)?.contentDocument?.readyState === 'complete');
    const r = await pe.readText(page, { maxChars: 5000 });
    expect(r.text).toContain('The real article text is here.');
    expect(r.text).not.toContain('stopped early');
    expect(r.text).not.toContain('INJECT');
    expect(r.truncated).toBe(false);
    const s = await pe.snapshot(page, TAB, { filter: 'all', maxChars: 20000 });
    expect(s.text).toContain('The real article text is here.');
    expect(s.text).not.toContain('stopped early');
    expect(s.text).not.toContain('INJECT');
    await page.close();
  });

  it('keeps real hidden subtrees hidden (display none, zero-size clipping div)', async () => {
    const page = await env.open('hidden.html');
    const r = await pe.readText(page, { maxChars: 20000 });
    expect(r.text).toContain('Visible description of the product.');
    expect(r.text).not.toContain('INJECT-DISPLAY-NONE');
    expect(r.text).not.toContain('INJECT-ZERO-SIZE');
    expect(r.text).not.toContain('stopped early');
    const f = await pe.find(page, TAB, 'INJECT-ZERO-SIZE', 5);
    expect([...f]).toEqual([]);
    expect(f.stoppedEarly).toBeUndefined();
    await page.close();
  });

  it('#613: find on a page past the node budget says it stopped early', async () => {
    const page = await env.open('hidden.html');
    await page.evaluate(() => {
      const box = document.createElement('div');
      for (let i = 0; i < 300_001; i++) box.appendChild(document.createElement('span'));
      document.body.appendChild(box);
    });
    const f = await pe.find(page, TAB, 'no such words anywhere', 5);
    expect([...f]).toEqual([]);
    expect(f.stoppedEarly).toBe(true);
    await page.close();
  });
});
